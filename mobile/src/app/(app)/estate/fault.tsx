import { useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking } from "react-native";

import { repairsApi, type Ticket } from "@/api";
import { Banner, Button, Card, Screen, Text, TextField } from "@/components";
import { keys } from "@/hooks/queries";
import { ApiError, errorText } from "@/lib/api";

/** An estate resident reports a fault to the estate office; the maintenance assistant sorts it. */
export default function ReportFault() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { estate = "" } = useLocalSearchParams<{ estate: string }>();
  const [what, setWhat] = useState("");
  const [where, setWhere] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Ticket | null>(null);

  if (sent) {
    return (
      <Screen title={t("estate.fault.sent")} back>
        {sent.priority === "emergency" ? (
          <Card>
            <Text>{t("repairs.form.emergency")}</Text>
            <Button
              title={t("repairs.form.call112")}
              variant="secondary"
              onPress={() => void Linking.openURL("tel:112")}
            />
          </Card>
        ) : null}
        <Card>
          <Text>
            {t("estate.fault.sentBody", {
              ref: sent.reference,
              category: t(`repairs.category.${sent.category}`),
              priority: t(`repairs.priority.${sent.priority}`),
            })}
          </Text>
        </Card>
        <Button
          title={t("common.done")}
          variant="ghost"
          onPress={() => router.back()}
        />
      </Screen>
    );
  }

  const submit = async () => {
    if (busy) return;
    if (what.trim().length < 10) {
      setError(t("estate.fault.tooShort"));
      return;
    }
    setError(undefined);
    setBanner(null);
    setBusy(true);
    try {
      const ticket = await repairsApi.estateFault({
        estate,
        description: what.trim(),
        where: where.trim(),
      });
      await qc.invalidateQueries({ queryKey: keys.tickets });
      setSent(ticket);
    } catch (err) {
      if (err instanceof ApiError && err.fieldMessage("description"))
        setError(err.fieldMessage("description"));
      else setBanner(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={t("estate.fault.title")}
      back
      footer={
        <Button
          title={t("estate.fault.send")}
          loading={busy}
          onPress={() => void submit()}
        />
      }
    >
      {banner ? <Banner message={banner} /> : null}
      <Text>{t("estate.fault.intro")}</Text>
      <TextField
        label={t("estate.fault.what")}
        hint={t("estate.fault.whatHint")}
        error={error}
        value={what}
        maxLength={2000}
        multiline
        onChangeText={setWhat}
      />
      <TextField
        label={t("estate.fault.where")}
        hint={t("estate.fault.whereHint")}
        value={where}
        maxLength={200}
        onChangeText={setWhere}
      />
      <Text variant="caption" className="text-ink-600">
        {t("estate.fault.aiNote")}
      </Text>
    </Screen>
  );
}
