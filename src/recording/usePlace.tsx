import { sessionSpeech } from "../../shared/speech";
import { useState } from "react";
import type { Language } from "../../shared/meetings";
import { T, usePrefs } from "../prefs";
import type { Source } from "../recorder";
import { type Place, useApp } from "../store";
import { ProjectPicker } from "../ProjectPicker";
import { useDestinations } from "../projectChoices";
import { Select } from "../ui";
import { languageChoices } from "../languageChoices";

export function usePlace(language: Language, folder: string | null, disabled = false) {
  const [place, setPlace] = useState<Place>({ language, folder });
  const projects = useDestinations();
  const validPlace = !place.folder || projects.has(place.folder);
  const fields = (
    <div className="pair capture-place">
      <label className="field">
        <span>{T("Spoken language", "話されている言語")}</span>
        <Select
          value={place.language}
          disabled={disabled}
          options={languageChoices()}
          onChange={(language) => setPlace({ ...place, language })}
        />
      </label>
      <ProjectPicker
        projects={projects}
        value={place.folder ?? ""}
        disabled={disabled}
        onChange={(id) => setPlace({ ...place, folder: id || null })}
      />
    </div>
  );
  return { place, validPlace, fields };
}

/** Audio and video use the same destination, live preference, and start sequence. */
export function useRecordingSetup(folder: string | null) {
  const { show, start, session } = useApp();
  const { spoken } = usePrefs();
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState("");
  const { place, validPlace, fields } = usePlace(spoken, folder, starting);
  const disabled = starting || !validPlace;
  async function begin(source: Omit<Source, "language" | "folder" | "live">) {
    if (disabled) return;
    setStarting(true);
    setProblem("");
    const error = await start({
      ...source,
      ...place,
      live: sessionSpeech(session).live && (session.me?.settings.live ?? false),
    });
    if (error) {
      setProblem(error);
      setStarting(false);
    } else show(null);
  }
  return { fields, starting, disabled, problem, begin };
}
