using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "probe", worker = (
compatibilityDate = "2026-05-15",
compatibilityFlags = ["nodejs_compat"],
modules = [(name = "probe.js", esModule = embed "probe.js")]
))]);
