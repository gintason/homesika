import { useState } from "react";

import {
  Banner,
  Button,
  Card,
  Dialog,
  Select,
  Spinner,
} from "../../components";
import { strings } from "../../i18n";
import { api, errorText } from "../../lib/api";
import { useOrg } from "../../lib/org";
import type { ReminderPreview, ReminderStage } from "../../lib/types";

const t = strings.settings;
const STAGES = Object.keys(t.previewStages) as ReminderStage[];

/** Shows a sample reminder in the standard wording and in AI wording, so a manager can judge it first. */
export function ReminderPreviewButton() {
  const { org } = useOrg();
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<ReminderStage>("late_7");
  const [language, setLanguage] = useState<"en" | "pcm">("en");
  const [data, setData] = useState<ReminderPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (s = stage, l = language) => {
    setBusy(true);
    setError(null);
    try {
      setData(
        await api<ReminderPreview>(`/orgs/${org.id}/reminder-preview/`, {
          query: { stage: s, language: l },
        }),
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          setOpen(true);
          void load();
        }}
      >
        {t.preview}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t.previewTitle}
        description={t.previewNote}
        footer={
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {strings.common.close}
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label={t.previewStage}
              options={STAGES.map((s) => ({
                value: s,
                label: t.previewStages[s],
              }))}
              value={stage}
              onChange={(e) => {
                const s = e.target.value as ReminderStage;
                setStage(s);
                void load(s, language);
              }}
            />
            <Select
              label={t.previewLanguage}
              options={(["en", "pcm"] as const).map((l) => ({
                value: l,
                label: t.previewLanguages[l],
              }))}
              value={language}
              onChange={(e) => {
                const l = e.target.value as "en" | "pcm";
                setLanguage(l);
                void load(stage, l);
              }}
            />
          </div>
          {error && <Banner tone="error">{error}</Banner>}
          <div aria-live="polite" aria-busy={busy}>
            {busy ? (
              <p className="flex items-center gap-2 text-sm text-ink-600">
                <Spinner /> {strings.app.loading}
              </p>
            ) : (
              data && (
                <div className="space-y-3">
                  <Card as="div" title={t.standardWording} className="!p-4">
                    <p className="whitespace-pre-wrap text-sm text-ink-800">
                      {data.template}
                    </p>
                  </Card>
                  <Card as="div" title={t.aiWordingLabel} className="!p-4">
                    {data.ai ? (
                      <p className="whitespace-pre-wrap text-sm text-ink-800">
                        {data.ai}
                      </p>
                    ) : (
                      <p className="text-sm text-ink-600">{t.aiUnavailable}</p>
                    )}
                  </Card>
                </div>
              )
            )}
          </div>
        </div>
      </Dialog>
    </>
  );
}
