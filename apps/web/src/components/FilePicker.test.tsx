// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { FilePicker } from "./FilePicker.js";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";

void initReactI18next;

const EN = {
  filePicker: {
    tapToChoose: "Choose a file",
    tapToChange: "Tap to change",
    hint: "Up to {{size}}",
    tooLarge: "File too large (max {{size}})",
    emptyFile: "This file is empty (0 bytes). Please choose a non-empty file.",
    ariaChoose: "Choose a file to upload",
    ariaSelected: "Selected file {{name}}. Press Enter to choose a different file.",
  },
};
const CS = {
  filePicker: {
    tapToChoose: "Vyberte soubor",
    tapToChange: "Klepnutím změníte",
    hint: "Až {{size}}",
    tooLarge: "Soubor je příliš velký (max {{size}})",
    emptyFile: "Tento soubor je prázdný (0 bajtů). Vyberte prosím neprázdný soubor.",
    ariaChoose: "Vyberte soubor k nahrání",
    ariaSelected: "Vybraný soubor {{name}}. Stiskněte Enter pro výběr jiného souboru.",
  },
};

beforeEach(async () => {
  await i18n.init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: EN }, cs: { translation: CS } },
    interpolation: { escapeValue: false },
  });
});

afterEach(() => {
  cleanup();
});

describe("FilePicker i18n", () => {
  it("uses localized aria-label in English", () => {
    void i18n.changeLanguage("en");
    render(
      <I18nextProvider i18n={i18n}>
        <FilePicker file={null} onFile={() => {}} />
      </I18nextProvider>,
    );
    expect(screen.getByRole("button")).toHaveAttribute("aria-label", "Choose a file to upload");
  });

  it("uses localized aria-label in Czech", () => {
    void i18n.changeLanguage("cs");
    render(
      <I18nextProvider i18n={i18n}>
        <FilePicker file={null} onFile={() => {}} />
      </I18nextProvider>,
    );
    expect(screen.getByRole("button")).toHaveAttribute("aria-label", "Vyberte soubor k nahrání");
  });

  it("renders dynamic upload limit hint for default 2 GB and custom 200 GB servers", () => {
    void i18n.changeLanguage("en");
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <FilePicker file={null} onFile={() => {}} />
      </I18nextProvider>,
    );
    expect(screen.getByText("Up to 2 GB")).toBeInTheDocument();

    rerender(
      <I18nextProvider i18n={i18n}>
        <FilePicker file={null} onFile={() => {}} maxFileSizeBytes={200 * 1024 * 1024 * 1024} />
      </I18nextProvider>,
    );
    expect(screen.getByText("Up to 200 GB")).toBeInTheDocument();
  });

  it("rejects 0-byte files with an inline error", () => {
    void i18n.changeLanguage("en");
    let picked: File | null = null;
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <FilePicker file={null} onFile={(f) => { picked = f; }} />
      </I18nextProvider>,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const emptyFile = new File([], "empty.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [emptyFile] } });

    expect(picked).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(/empty \(0 bytes\)/i);
  });
});

