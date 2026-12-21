import { createRoot } from "react-dom/client";
import { App } from "../../src/frontend/App";
import { failure, success } from "../../src/frontend/api";
import type { Client, Result } from "../../src/frontend/api";
import { mockKey, mockRuntime } from "../../src/frontend/mockClient";

type Operation = keyof Client;
const secondKey = "MOCKPAY-202";
function gate() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>(release => { resolve = release; });
  return { promise, resolve };
}

export function mountHarness(element: HTMLElement) {
  const { client, host } = mockRuntime({ partial: true });
  let issue: string | null = null;
  let denyEvidence = false;
  const gates = new Map<Operation, ReturnType<typeof gate>>();
  const counts: Partial<Record<Operation, number>> = {};
  async function run<T>(operation: Operation, action: () => Promise<Result<T>>): Promise<Result<T>> {
    counts[operation] = (counts[operation] ?? 0) + 1;
    await gates.get(operation)?.promise;
    return action();
  }
  const injected: Client = {
    getIssueContext: key => run("getIssueContext", async () => {
      if (key === secondKey) return success({ issueKey: key, title: "Second issue has no snapshot" });
      return client.getIssueContext(key);
    }),
    getLatestAnalysis: key => run("getLatestAnalysis", () => key === secondKey ? Promise.resolve(success(null)) : client.getLatestAnalysis(key)),
    analyzeChange: draft => run("analyzeChange", () => client.analyzeChange(draft)),
    getEvidence: input => run("getEvidence", () => denyEvidence ? Promise.resolve(failure("RESOURCE_UNAVAILABLE")) : client.getEvidence(input)),
    simulateChange: input => run("simulateChange", () => client.simulateChange(input)),
    prepareMitigation: input => run("prepareMitigation", () => client.prepareMitigation(input)),
    createMitigationTasks: input => run("createMitigationTasks", () => client.createMitigationTasks(input)),
  };
  const root = createRoot(element);
  root.render(<App client={injected} host={{ ...host, issue: async () => issue }} />);
  return {
    enter() { issue = mockKey; },
    switchIssue() {
      issue = issue === mockKey ? secondKey : mockKey;
      window.dispatchEvent(new Event("focus"));
    },
    rejectEvidence() { denyEvidence = true; },
    counts,
    hold(operation: Operation) { gates.set(operation, gate()); },
    release(operation: Operation) {
      gates.get(operation)?.resolve();
      gates.delete(operation);
    },
    unmount() { root.unmount(); },
  };
}
