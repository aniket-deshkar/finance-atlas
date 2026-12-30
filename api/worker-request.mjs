export async function withWorkerSignal(reply, invoke) {
  const controller = new AbortController();
  const close = () => controller.abort();
  reply.raw.once("close", close);
  try {
    if (reply.raw.destroyed) close();
    controller.signal.throwIfAborted();
    const result = await invoke(controller.signal);
    controller.signal.throwIfAborted();
    return result;
  } finally {
    reply.raw.off("close", close);
  }
}

export function workerFailure(error, signal) {
  if (signal.aborted) return "cancelled";
  if (["TimeoutError", "AbortError"].includes(error?.name) ||
      ["ETIMEDOUT", "ECONNABORTED"].includes(error?.code) ||
      (error?.response?.status ?? error?.status) === 504) return "timeout";
  return "failed";
}
