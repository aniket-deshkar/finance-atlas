import json
import os
from contextlib import aclosing
from uuid import uuid4

from fastapi import HTTPException, Request
from google.adk.agents.run_config import RunConfig
from google.adk.models import Gemini
from google.adk.runners import InMemoryRunner
from google.auth import default as google_credentials
from google.genai import types
from google.genai.errors import APIError
from pydantic import ValidationError


STATUS_CODES = {
    403: "PERMISSION_DENIED",
    429: "RESOURCE_EXHAUSTED",
    503: "UNAVAILABLE",
    504: "DEADLINE_EXCEEDED",
}


class ModelResponseError(ValueError):
    def __init__(self, code):
        super().__init__("Model response unavailable.")
        self.code = code if code in {"PERMISSION_DENIED", "RESOURCE_EXHAUSTED", "UNAVAILABLE", "DEADLINE_EXCEEDED"} else None


def _resolve_project() -> str:
    project = os.environ.get("GOOGLE_CLOUD_PROJECT") or os.environ.get("GCLOUD_PROJECT")
    if project:
        return project
    _, detected = google_credentials()
    if detected:
        return detected
    raise ValueError("GOOGLE_CLOUD_PROJECT is required.")


def vertex_model(model: str, location: str) -> Gemini:
    return Gemini(model=model, client_kwargs={
        "enterprise": True,
        "project": _resolve_project(),
        "location": location,
        "http_options": types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1)),
    })


async def run_agent(agent, payload):
    app_name = "finance_atlas"
    runner = InMemoryRunner(agent=agent, app_name=app_name)
    try:
        session = await runner.session_service.create_session(
            app_name=app_name, user_id="owner", session_id=str(uuid4()),
        )
        prompt = types.Content(role="user", parts=[
            types.Part(text=json.dumps(payload, ensure_ascii=False, separators=(",", ":"))),
        ])
        try:
            async with aclosing(runner.run_async(
                user_id="owner", session_id=session.id, new_message=prompt, run_config=RunConfig(max_llm_calls=1),
            )) as events:
                async for event in events:
                    if event.error_code:
                        raise ModelResponseError(event.error_code)
                    if event.author != agent.name or not event.is_final_response() or not event.content:
                        continue
                    text = "".join(part.text or "" for part in event.content.parts or [] if not part.thought)
                    if text.strip():
                        return text, event
        except APIError as error:
            raise ModelResponseError(STATUS_CODES.get(error.code)) from None
        raise ValueError("The agent did not return a final answer.")
    finally:
        await runner.close()


async def read_json(request: Request, limit: int, schema=None):
    if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
        raise HTTPException(415, "Expected JSON.")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise HTTPException(413, "The request is too large.")
        data.extend(chunk)
    try:
        return schema.model_validate_json(data) if schema else json.loads(data)
    except (ValidationError, ValueError):
        raise HTTPException(400, "The request is invalid.") from None
