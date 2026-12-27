export const PROTOCOL = 1;
export const services = ["discord", "meet", "test", "finish"] as const;
export type Service = (typeof services)[number];
export type Call =
  | { service: "discord"; guild: string; channel: string; destination?: string; locale: string }
  | { service: "meet"; url: string; locale: string }
  | { service: "test"; seconds: number };
export type Phase = "joining" | "lobby" | "announcing" | "recording" | "finishing";
export const failures = [
  "no-runner",
  "refused",
  "guest-blocked",
  "signin-required",
  "not-admitted",
  "notice-failed",
  "call-ended",
  "nobody-spoke",
  "lost",
  "bad-credentials",
] as const;
export type Failure = (typeof failures)[number];
export type Slots = Partial<Record<Service, number>>;
export const googleStates = ["guest", "connecting", "ready", "expired", "checking", "error"] as const;
export type GoogleState = (typeof googleStates)[number];
export type Online = { google?: GoogleState; key: string; instance: string; free: Slots; capacity: Slots };
export type Track = {
  person: { id: string; name: string } | null;
  file: string;
  parts: { at: number; from: number; length: number }[];
};
export type Piece = { attempt: number; track: string; n: number; at: number; name: string | null };
export type Job = {
  id: string;
  meeting: string;
  attempt: number;
  service: Service;
  call: Call | null;
  token?: string;
  phase: Phase;
  stopping: number;
  started: number;
};
export function meetLink(input: string) {
  const code = /^https:\/\/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})(?:[/?#].*)?$/.exec(
    input.trim(),
  )?.[1];
  return code ? "https://meet.google.com/" + code : null;
}
