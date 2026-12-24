import { describe, expect, it } from "vitest";
import { accessTo, readAddress } from "../extension/address";

describe("the address of an OpenMimi", () => {
  it.each([
    ["mimi.example.com", "https://mimi.example.com"],
    ["  https://mimi.example.com/m/abc?x=1#y ", "https://mimi.example.com"],
    ["MIMI.Example.com/", "https://mimi.example.com"],
    ["https://mimi.example.com:8443/", "https://mimi.example.com:8443"],
    ["localhost:8787", "http://localhost:8787"],
    ["http://localhost:8787/folders", "http://localhost:8787"],
    ["https://localhost", "https://localhost"],
  ])("reads %s", (typed, origin) => expect(readAddress(typed)).toBe(origin));
  it.each([
    "",
    "   ",
    "mimi",
    "http://mimi.example.com",
    "ftp://mimi.example.com",
    "javascript:alert(1)",
    "file:///etc/hosts",
    "https://me:secret@mimi.example.com",
    "https://",
    "two words.com",
  ])("turns down %j", (typed) => expect(readAddress(typed)).toBeNull());
  it("asks Chrome for one host, and knows that ports share it", () => {
    expect(accessTo("https://mimi.example.com")).toBe("https://mimi.example.com/*");
    expect(accessTo("http://localhost:8787")).toBe(accessTo("http://localhost:5173"));
    expect(accessTo("https://a.example.com")).not.toBe(accessTo("https://b.example.com"));
  });
});
