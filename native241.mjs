// No secrets, no auth file and no network. Run after compiling upstream.
import { createEngine } from "./upstream/dist/engine/factory.js"
export default {
  async test() {
    let calls = 0
    const noNetwork = async () => { calls++; throw Error("Unexpected network call") }
    let reason
    try {
      createEngine({
        version: "1.0.4", model: { provider: "chatgpt", model: "offline-probe" },
        fetch: noNetwork,
      })
    } catch (error) { reason = error.message }
    console.log(JSON.stringify({reason, calls}))
    if (reason !== "a ChatGPT model needs the sign-in's file" || calls !== 0)
      throw Error("Expected original sign-in guard to stop before network access")
  },
}
