// A request with Content-Length 0 can still carry an empty ReadableStream.
export async function emptyBody(request: Request) {
  if (Number(request.headers.get('content-length')) !== 0) return false
  if (!request.body) return true
  const reader = request.body.getReader()
  try {
    for (;;) {
      const {done,value} = await reader.read()
      if (done) return true
      if (value.byteLength) return false
    }
  } catch { return false }
  finally { await reader.cancel().catch(() => {}) }
}
