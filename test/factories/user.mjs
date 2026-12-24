export function user(overrides = {}) {
  return { id: "everyone", settings: {}, ...overrides };
}

export function session(overrides = {}) {
  return {
    signedIn: true,
    missing: [],
    calendars: [],
    workspace: { name: "Test" },
    me: user(),
    ...overrides,
  };
}
