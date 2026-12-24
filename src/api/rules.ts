import type { Flow, Rule, Sweep } from "../../shared/rules";
import { call, read } from "./transport";

export const rulesApi = {
  rules: () => read<Rule[]>("/rules"),
  makeRule: (name: string, body: Flow | Sweep, enabled = true) =>
    call("/rules", "POST", { name, body, enabled }),
  changeRule: (id: string, change: { name?: string; enabled?: boolean; body?: Flow | Sweep }) =>
    call(`/rules/${id}`, "PATCH", change),
  removeRule: (id: string) => call(`/rules/${id}`, "DELETE"),
  /** How many records a deletion rule would take today. */
  ruleCount: async (body: Sweep, id?: string) =>
    ((await (await call("/rules/count", "POST", { body, id })).json()) as { count: number }).count,
};
