import { useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, View } from "react-native";

import { securityReportsApi, type MySecurityReport } from "@/api";
import { Banner, Button, Card, Screen, Text, TextField } from "@/components";
import { keys, useMySecurityReports } from "@/hooks/queries";
import { ApiError, errorText } from "@/lib/api";
import { formatDateTime } from "@/lib/date";

const call112 = () => Linking.openURL("tel:112").catch(() => {});

/** A non-emergency security concern. Rules sort it at once (urgent ones alert security), then AI reads it. */
export default function ReportConcern() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { estate = "" } = useLocalSearchParams<{ estate: string }>();
  const mine = useMySecurityReports();
  const [what, setWhat] = useState("");
  const [where, setWhere] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<MySecurityReport | null>(null);

  if (sent) {
    const urgent = sent.urgency === "high" || sent.urgency === "critical";
    return (
      <Screen title={t("estate.report.sent")} back>
        {sent.call_police ? (
          <Card>
            <Text variant="title">{t("estate.report.danger")}</Text>
            <Button
              title={t("estate.panic.call112")}
              variant="destructive"
              onPress={call112}
            />
          </Card>
        ) : null}
        <Card>
          <Text>{t("estate.report.sentBody")}</Text>
          {urgent ? (
            <Text className="text-ink-700">
              {t("estate.report.urgentSent")}
            </Text>
          ) : null}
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
      setError(t("estate.report.tooShort"));
      return;
    }
    setError(undefined);
    setBanner(null);
    setBusy(true);
    try {
      const r = await securityReportsApi.create({
        estate,
        description: what.trim(),
        where: where.trim(),
      });
      await qc.invalidateQueries({ queryKey: keys.securityReports });
      setSent(r);
    } catch (err) {
      if (err instanceof ApiError && err.fieldMessage("description"))
        setError(err.fieldMessage("description"));
      else setBanner(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const reports = (mine.data?.results ?? [])
    .filter((r) => !estate || r.estate === estate)
    .slice(0, 5);
  return (
    <Screen
      title={t("estate.report.title")}
      back
      footer={
        <Button
          title={t("estate.report.send")}
          loading={busy}
          onPress={() => void submit()}
        />
      }
    >
      <Banner tone="info" message={t("estate.report.emergency")} />
      {banner ? <Banner message={banner} /> : null}
      <TextField
        label={t("estate.report.what")}
        hint={t("estate.report.whatHint")}
        error={error}
        value={what}
        maxLength={1000}
        multiline
        numberOfLines={4}
        onChangeText={setWhat}
      />
      <TextField
        label={t("estate.report.where")}
        hint={t("estate.report.whereHint")}
        value={where}
        maxLength={200}
        onChangeText={setWhere}
      />
      <Text variant="caption" className="text-ink-600">
        {t("estate.report.aiNote")}
      </Text>
      <View className="gap-2">
        <Text variant="title" accessibilityRole="header">
          {t("estate.report.mine")}
        </Text>
        {reports.length === 0 ? (
          <Text className="text-ink-600">{t("estate.report.none")}</Text>
        ) : (
          reports.map((r) => (
            <Card key={r.id}>
              <Text variant="caption" className="text-ink-600">
                {formatDateTime(r.created_at)} ·{" "}
                {t(`estate.report.statuses.${r.status}`)}
              </Text>
              <Text>{r.description}</Text>
              {r.note ? (
                <Text className="text-ink-700">
                  {t("estate.report.note", { note: r.note })}
                </Text>
              ) : null}
            </Card>
          ))
        )}
      </View>
    </Screen>
  );
}
