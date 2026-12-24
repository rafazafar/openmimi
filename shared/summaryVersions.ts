import type { Summary } from "./minutes";

export type Version = { summary: Summary; edited: boolean; template: string | null };
export type Versions = Record<string, Version>;
type Minutes = {
  summary: Summary | null;
  edited: boolean;
  template: string | null;
  minutesLanguage: string | null;
  versions?: Versions;
};

/** The empty key means "follow transcript". Do not guess a language for imported or mixed minutes. */
export function allVersions(m: Minutes): Versions {
  const versions = { ...m.versions };
  if (m.summary)
    versions[m.minutesLanguage ?? ""] = { summary: m.summary, edited: m.edited, template: m.template };
  return versions;
}

export function selectVersion<M extends Minutes>(m: M, key: string): M {
  const versions = allVersions(m),
    selected = versions[key];
  if (!Object.hasOwn(versions, key) || !selected) return m;
  delete versions[key];
  return { ...m, ...selected, minutesLanguage: key || null, versions };
}

// A timestamp can refer to multiple tasks. Only link a unique task on each side.
function tasks(s: Summary) {
  const result = new Map<number, boolean | null>();
  for (const { blocks } of s.sections)
    for (const b of blocks) {
      if (b.kind === "todo" && b.segment !== null)
        result.set(b.segment, result.has(b.segment) ? null : !!b.done);
    }
  return result;
}

export function saveVersion<M extends Minutes>(
  m: M,
  key: string,
  summary: Summary,
  generated?: { template: string | null },
): M {
  const versions = allVersions(m),
    previous = versions[key];
  const states = tasks(summary);
  if (generated) {
    // Keep completed work when adding a language or regenerating one.
    const source = previous?.summary ?? m.summary;
    const prior = source && tasks(source);
    summary = mapTasks(summary, states, prior ?? new Map());
  } else if (previous) {
    const before = tasks(previous.summary);
    for (const [id, done] of states) if (before.get(id) == null || before.get(id) === done) states.delete(id);
    for (const [lang, version] of Object.entries(versions))
      if (lang !== key && states.size) {
        versions[lang] = { ...version, summary: mapTasks(version.summary, tasks(version.summary), states) };
      }
  }
  versions[key] = {
    summary,
    edited: !generated,
    template: generated ? generated.template : (previous?.template ?? null),
  };
  const active = generated ? key : (m.minutesLanguage ?? "");
  const selected = versions[active]!;
  delete versions[active];
  return { ...m, ...selected, minutesLanguage: active || null, versions };
}

function mapTasks(
  summary: Summary,
  own: ReturnType<typeof tasks>,
  states: ReturnType<typeof tasks>,
): Summary {
  return {
    ...summary,
    sections: summary.sections.map((s) => ({
      ...s,
      blocks: s.blocks.map((b) => {
        if (b.kind !== "todo" || b.segment === null || own.get(b.segment) == null) return b;
        const done = states.get(b.segment);
        return done == null || done === !!b.done ? b : { ...b, done };
      }),
    })),
  };
}
