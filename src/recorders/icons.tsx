import { PROVIDERS, type Provider } from "../../shared/recorders/types";

// Small hardware studies. Openings are cut out so the surface behind the device shows through.
const devices = {
  plaud: <><path fillRule="evenodd" d="M15 7h23q4 0 4 4v42q0 4-4 4H15q-4 0-4-4V11q0-4 4-4Zm3 6a2 2 0 0 0 0 4h7a2 2 0 0 0 0-4Zm-2 10h21v1.6H16Zm0 5h21v1.6H16Zm0 5h21v1.6H16Z"/><path fillRule="evenodd" d="M46 29a6 6 0 0 1 12 0v22a6 6 0 0 1-12 0Zm6-1a2 2 0 1 0 0 4 2 2 0 1 0 0-4Z"/></>,
  omi: <><path fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" d="M16 5q0 13 14 23m18-23q0 13-14 23"/><path fillRule="evenodd" d="M28 22h8v4a16.5 16.5 0 1 1-8 0Zm4 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4Zm-9 11a9 9 0 0 0 18 0h-2a7 7 0 0 1-14 0Z"/></>,
  pocket: <g transform="rotate(12 32 32)"><rect x="20" y="6" width="24" height="14" rx="5"/><path fillRule="evenodd" d="M11 31q0-15 15-15h12q15 0 15 15v10q0 15-15 15H26q-15 0-15-15Zm21-7a12 12 0 1 0 0 24 12 12 0 1 0 0-24Zm0 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20Zm-2 8h4v4h-4Z"/></g>,
  clip: <g transform="rotate(24 32 32)"><path d="M34 10q12-2 12 10v24l-5 7V20q0-5-7-4Z"/><path fillRule="evenodd" d="M17 16a10 10 0 0 1 20 0v32a10 10 0 0 1-20 0Zm10-4a4 4 0 1 0 0 8 4 4 0 1 0 0-8Zm-5 29h10v2H22Zm0 5h10v2H22Z"/></g>,
  essential: <><path fillRule="evenodd" d="M7 36q0-8 9-8h22q9 0 9 8v2H7Zm0 5h40v4q0 11-11 11H18Q7 56 7 45Zm18 4h4v2h-4Z"/><path fillRule="evenodd" d="M41 10c6-6 17-2 17 6 0 5-3 7-3 11v10a3 3 0 0 1-6 0V22c-5 2-12 0-12-5v-4q0-3 4-3Zm0 3v5h2v-5Z"/></>,
  onemira: <path fillRule="evenodd" d="M14 20 21 9h25l6 11ZM12 23h42v24l-6 8H17l-5-8Zm6 5v13h30V28Zm8 18v3h13v-3Zm-4-14h2v5h-2Zm5-2h2v9h-2Zm5 3h2v3h-2Zm5-2h2v7h-2Zm5 1h2v5h-2Z"/>,
  hidock: <path fillRule="evenodd" d="M5 37 16 16q1-2 4-2h24q3 0 4 2l11 21Zm17-15-4 8h28l-4-8Zm-1 6 2-4h18l2 4ZM4 40h56v6q0 5-5 5H9q-5 0-5-5Zm7 4v3h10v-3Zm14 0v3h5v-3Zm24 0v3h4v-3Z"/>,
};
export function Device({ provider }: { provider: Provider }) {
  return <svg className="recorder-device" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">{devices[provider]}</svg>;
}
export function Devices() {
  return <span className="recorder-devices" aria-hidden="true">{PROVIDERS.map((p) => <Device key={p} provider={p} />)}</span>;
}
const glyphs = {
  audio: "M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4",
  transcript: "M4 5h16M4 10h10M4 15h16M4 20h8",
  summary: "M6 3h9l4 4v14H5V3Zm8 0v5h5M9 12h6m-6 4h4",
  live: "M9 8a5 5 0 0 0 0 8m6-8a5 5 0 0 1 0 8M6 5a9 9 0 0 0 0 14M18 5a9 9 0 0 1 0 14M12 11v2",
  webhooks: "M12 7 7 16m2 1h9m-1-2-4-7M9 8a4 4 0 1 1 7-2M8 21a4 4 0 1 1-4-7m14-1a4 4 0 1 1-3 7",
  check: "m5 12 4 4L19 6", plus: "M5 12h14M12 5v14", copy: "M8 8h12v13H8zM16 4H4v13",
};
export function Glyph({ name }: { name: keyof typeof glyphs }) {
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[name]} /></svg>;
}
