from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient
from google.adk.agents import LlmAgent
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_response import LlmResponse
from google.genai import types
from google.genai.errors import ClientError

from assistant import Answer, MailClassification
from main import app
from runtime import ModelResponseError, run_agent


class FixtureModel(BaseLlm):
    async def generate_content_async(self, llm_request, stream=False):
        text = llm_request.contents[-1].parts[0].text
        assert "fictional question" in text
        assert llm_request.config.response_schema is Answer
        yield LlmResponse(
            content=types.Content(role="model", parts=[
                types.Part(text='{"answer":"Review the supplied figures.","references":["overview"]}'),
            ]),
            usage_metadata=types.GenerateContentResponseUsageMetadata(prompt_token_count=20, candidates_token_count=8),
        )


class PolicyModel(BaseLlm):
    async def generate_content_async(self, llm_request, stream=False):
        assert any(tool.google_search is not None for tool in llm_request.config.tools or [])
        payload = llm_request.contents[-1].parts[0].text
        assert "Fictional public policy" in payload and "history" not in payload
        yield LlmResponse(
            content=types.Content(role="model", parts=[types.Part(text="Review the published policy terms.")]),
            grounding_metadata=types.GroundingMetadata(
                grounding_chunks=[types.GroundingChunk(
                    web=types.GroundingChunkWeb(title="Public wording", uri="https://example.test/policy"),
                )],
                web_search_queries=["fictional public policy"],
            ),
            usage_metadata=types.GenerateContentResponseUsageMetadata(prompt_token_count=20, candidates_token_count=8),
        )


class RuntimeTests(IsolatedAsyncioTestCase):
    async def test_sdk_runner_returns_validated_text_and_usage(self):
        agent = LlmAgent(name="fixture", model=FixtureModel(model="fixture"), instruction="Reply from the fixture.", output_schema=Answer)
        text, event = await run_agent(agent, {"question": "fictional question"})
        self.assertEqual(Answer.model_validate_json(text).references, ["overview"])
        self.assertEqual(event.usage_metadata.candidates_token_count, 8)

    async def test_provider_permission_failure_keeps_status_without_details(self):
        class DeniedModel(BaseLlm):
            async def generate_content_async(self, llm_request, stream=False):
                if stream:
                    yield LlmResponse()
                raise ClientError(403, {"error":{"code":403, "status":"PERMISSION_DENIED", "message":"Fictional provider details"}})

        agent = LlmAgent(name="denied", model=DeniedModel(model="fixture"), instruction="Run the fixture.")
        with self.assertRaises(ModelResponseError) as failure:
            await run_agent(agent, {"question":"fictional question"})
        self.assertEqual(failure.exception.code, "PERMISSION_DENIED")
        self.assertNotIn("Fictional provider details", str(failure.exception))


class WorkerRoutes(TestCase):
    def test_chat_uses_the_adk_runner_and_keeps_grounding_references(self):
        client = TestClient(app)
        body = {
            "id": "2c8d72ab-a0e1-462c-870f-4192a186f4dd",
            "model": "gemini-3.5-flash-lite",
            "location": "global",
            "reasoning": "low",
            "maxOutput": 768,
            "question": "fictional question",
            "context": [{"ref": "overview", "start": "2026-11-01", "end": "2026-11-30", "values": {"savings": 200}}],
            "history": [],
        }
        with patch("assistant.vertex_model", return_value=FixtureModel(model="fixture")):
            response = client.post("/chat", json=body)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["references"], ["overview"])
            self.assertEqual(response.json()["usage"]["calls"], 1)

            response = client.post("/chat", json={**body, "context": []})
            self.assertEqual(response.status_code, 503)

    def test_chat_rejects_non_sole_models(self):
        client = TestClient(app)
        body = {
            "id": "2c8d72ab-a0e1-462c-870f-4192a186f4dd",
            "model": "gemini-4-hydrogen",
            "location": "global",
            "reasoning": "low",
            "maxOutput": 768,
            "question": "fictional question",
            "context": [],
            "history": [],
        }
        self.assertEqual(client.post("/chat", json=body).status_code, 400)

    def test_worker_timeouts_preserve_unknown_provider_cost(self):
        client = TestClient(app)
        model = {"model": "gemini-3.5-flash-lite", "location": "global", "reasoning": "low", "maxOutput": 768}
        chat = {
            **model, "id": "2c8d72ab-a0e1-462c-870f-4192a186f4dd", "question": "Fictional question",
            "context": [{"ref": "overview", "start": "2026-11-01", "end": "2026-11-30", "values": {"savings": 200}}],
            "history": [],
        }
        with patch("assistant.run_specialist", side_effect=TimeoutError("private data")):
            response = client.post("/chat", json=chat)
            self.assertEqual(response.status_code, 504)
            self.assertNotIn("private data", response.text)
        with patch("assistant.vertex_model", return_value=PolicyModel(model=model["model"])), \
                patch("assistant.run_agent", side_effect=ModelResponseError("DEADLINE_EXCEEDED")):
            policy = {**model, "insurer": "Fictional insurer", "product": "Fictional policy", "uin": ""}
            self.assertEqual(client.post("/policy", json=policy).status_code, 504)
            self.assertEqual(client.post("/public-search", json={**model, "topic": "budgeting"}).status_code, 504)

    def test_worker_bounds_body_and_does_not_echo_input(self):
        client = TestClient(app)
        self.assertEqual(client.post("/policy", content="{}", headers={"content-type": "text/plain"}).status_code, 415)
        self.assertEqual(client.post("/chat", json={"large": "x" * 21_000}).status_code, 413)
        response = client.post("/chat", json={"secret": "fictional private value"})
        self.assertEqual(response.status_code, 400)
        self.assertNotIn("fictional private value", response.text)

    def test_policy_research_keeps_adk_grounding_and_search_usage(self):
        model = "gemini-3.5-flash-lite"
        with patch("assistant.vertex_model", return_value=PolicyModel(model=model)):
            response = TestClient(app).post("/policy", json={
                "insurer": "Fictional insurer", "product": "Fictional public policy", "uin": "",
                "model": model, "location": "global", "reasoning": "low", "maxOutput": 768,
            })
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["sources"], [{"title": "Public wording", "url": "https://example.test/policy"}])
        self.assertEqual(response.json()["usage"]["search"], 1)

    def test_worker_exposes_health_and_healthz(self):
        client = TestClient(app)
        self.assertEqual(client.get("/health").json(), {"status": "ok"})
        self.assertEqual(client.get("/healthz").json(), {"status": "ok"})

    def test_classify_mail_validates_schema_and_sanitizes_allowlists(self):
        class MailClassifierModel(BaseLlm):
            async def generate_content_async(self, llm_request, stream=False):
                assert llm_request.config.response_schema is MailClassification
                yield LlmResponse(
                    content=types.Content(role="model", parts=[
                        types.Part(text='{"verdict":"transaction","type":"expense","merchant":"Blue Tokai","category":"HallucinatedCat","accountId":"bad-acct","referenceId":"UTR 998877","reason":"Coffee purchase"}'),
                    ]),
                    usage_metadata=types.GenerateContentResponseUsageMetadata(prompt_token_count=30, candidates_token_count=12),
                )

        with patch("assistant.vertex_model", return_value=MailClassifierModel(model="gemini-3.5-flash-lite")):
            response = TestClient(app).post("/classify-mail", json={
                "id": "2c8d72ab-a0e1-462c-870f-4192a186f4dd",
                "model": "gemini-3.5-flash-lite",
                "location": "global",
                "reasoning": "low",
                "maxOutput": 256,
                "snippet": "Rs 320 spent at Blue Tokai via UPI Ref 998877",
                "categories": {"expense": ["Food", "Utilities"], "income": ["Paycheck"]},
                "accounts": [{"id": "hdfc-1", "name": "HDFC Savings", "type": "bank"}],
            })
        self.assertEqual(response.status_code, 200, response.text)
        cls = response.json()["classification"]
        self.assertEqual(cls["verdict"], "transaction")
        self.assertEqual(cls["merchant"], "Blue Tokai")
        self.assertEqual(cls["category"], "")
        self.assertEqual(cls["accountId"], "")
        self.assertEqual(cls["referenceId"], "UTR998877")
        self.assertEqual(response.json()["usage"]["input"], 30)

    def test_web_research_uses_google_search_and_url_context(self):
        class WebResearchModel(BaseLlm):
            async def generate_content_async(self, llm_request, stream=False):
                tools = llm_request.config.tools or []
                assert any(tool.google_search is not None for tool in tools)
                assert any(tool.url_context is not None for tool in tools)
                yield LlmResponse(
                    content=types.Content(role="model", parts=[types.Part(text="Forex markup is 3.5% per issuer T&C.")]),
                    grounding_metadata=types.GroundingMetadata(
                        grounding_chunks=[types.GroundingChunk(
                            web=types.GroundingChunkWeb(title="Public wording", uri="https://example.test/policy"),
                        )],
                        web_search_queries=["card forex markup"],
                    ),
                    usage_metadata=types.GenerateContentResponseUsageMetadata(prompt_token_count=25, candidates_token_count=12),
                )

        model = "gemini-3.5-flash-lite"
        with patch("assistant.vertex_model", return_value=WebResearchModel(model=model)):
            response = TestClient(app).post("/web-research", json={
                "model": model, "location": "global", "reasoning": "low", "maxOutput": 512,
                "question": "Check card forex markup",
                "urls": ["https://example.test/forex-terms"],
            })
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertTrue(any(s["url"] == "https://example.test/policy" for s in body["sources"]))
        self.assertTrue(any(s["url"] == "https://example.test/forex-terms" for s in body["sources"]))
        self.assertEqual(body["usage"]["search"], 1)
