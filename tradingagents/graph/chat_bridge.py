"""Local handoff for a ChatGPT orchestrator with shared workspace access.

The orchestrator assigns each role to a separate worker. No model credentials,
network server or autonomous worker spawning are required by this module.
"""
import json
from pathlib import Path
import re
import time
from uuid import uuid4

from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableLambda
from tradingagents.dataflows.research_run import current_run


def publish(path, payload):
    temp = path.with_suffix(".tmp-" + uuid4().hex)
    temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        path.hardlink_to(temp)
    finally:
        temp.unlink(missing_ok=True)


def messages(prompt):
    if isinstance(prompt, str):
        return [{"role": "user", "content": prompt}]
    if isinstance(prompt, list):
        return prompt
    return [m.model_dump(include={"type", "content", "tool_calls", "tool_call_id", "name"})
            for m in prompt.to_messages()]


class ChatBridge:
    def __init__(self, root, timeout=900):
        self.root = Path(root)
        self.root.mkdir(mode=0o700, parents=True, exist_ok=False)
        self.timeout = timeout

    def for_role(self, role):
        if not re.fullmatch("[a-z_]+", role):
            raise ValueError("Invalid role")
        return RoleModel(self, role)


class RoleModel:
    def __init__(self, bridge, role):
        self.bridge = bridge
        self.role = role

    def invoke(self, prompt):
        return self.exchange(prompt)

    def bind_tools(self, tools):
        return RunnableLambda(lambda prompt: self.exchange(prompt, tools=tools))

    def with_structured_output(self, schema):
        return RunnableLambda(lambda prompt: self.exchange(prompt, schema=schema))

    def exchange(self, prompt, tools=(), schema=None):
        run = current_run.get()
        if run is None:
            raise RuntimeError("The bridge requires a scoped research run")
        directory = self.bridge.root / run.id / self.role
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        request_id = uuid4().hex
        spec = {t.name: t for t in tools}
        packet = dict(id=request_id, run=run.id, role=self.role, symbol=run.symbol,
                      day=run.day, messages=messages(prompt),
                      tools={k: t.get_input_schema().model_json_schema() for k, t in spec.items()},
                      schema=schema.model_json_schema() if schema else None)
        publish(directory / (request_id + ".request.json"), packet)
        reply = directory / (request_id + ".reply.json")
        deadline = time.monotonic() + self.bridge.timeout
        while not reply.exists():
            if time.monotonic() >= deadline:
                raise TimeoutError(f"No response for {self.role}")
            time.sleep(.15)
        envelope = json.loads(reply.read_text(encoding="utf-8"))
        if any(envelope.get(k) != packet[k] for k in ("run", "id", "role")):
            raise ValueError("Mismatched response")
        value = envelope["response"]
        if schema:
            return schema.model_validate(value)
        if isinstance(value, str) and value.strip():
            return AIMessage(content=value)
        if not isinstance(value, list) or not value:
            raise ValueError("Expected text or tool calls")
        calls = []
        for name, args in value:
            if name not in spec:
                raise ValueError("Tool not available to this role")
            spec[name].get_input_schema().model_validate(args)
            calls.append(dict(id=uuid4().hex, name=name, args=args))
        return AIMessage(content="", tool_calls=calls)


def pending(root, role):
    if not re.fullmatch("[a-z_]+", role):
        raise ValueError("Invalid role")
    paths = [p for p in Path(root).glob(f"*/{role}/*.request.json")
             if not p.with_name(p.name.replace(".request.", ".reply.")).exists()]
    if len(paths) != 1:
        raise ValueError(f"Expected one pending request for {role}, found {len(paths)}")
    return paths[0]


def respond(path, value):
    path = Path(path)
    packet = json.loads(path.read_text(encoding="utf-8"))
    if path.name != packet["id"] + ".request.json":
        raise ValueError("Unexpected request path")
    reply = {key: packet[key] for key in ("id", "run", "role")}
    publish(path.with_name(packet["id"] + ".reply.json"), dict(reply, response=value))


def main():
    """Read one request or submit JSON from stdin using its exact ID."""
    import argparse
    import sys

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("role")
    parser.add_argument("--reply", metavar="REQUEST_ID")
    args = parser.parse_args()
    path = pending(args.root, args.role)
    if not args.reply:
        print(path.read_text(encoding="utf-8"))
    elif path.name != args.reply + ".request.json":
        parser.error("Stale request ID")
    else:
        respond(path, json.load(sys.stdin))


if __name__ == "__main__":
    main()
