import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { Ionicons } from "@expo/vector-icons";
import { Pressable, View } from "react-native";

import type { MyLease } from "@/api";
import { Badge, Banner, Button, Card, EmptyState, MoneyText, Screen, SkeletonCard, Text } from "@/components";
import { BillCategoryTiles } from "@/components/bills";
import { useLeases, useMyEstates, useOutstandingCharges } from "@/hooks/queries";
import { usePay } from "@/hooks/usePay";
import { errorText } from "@/lib/api";
import { groupCharges, summarise } from "@/lib/charges";
import { formatDate } from "@/lib/date";
import { formatKobo } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { useSession } from "@/store/session";
import { elevation } from "@/theme/elevation";
import tokens from "@/theme/tokens";

/** "My rent": what I owe, what's overdue, what's next, and one tap to pay each landlord. */
export default function Home() {
  const { t } = useTranslation();
  const profile = useSession((s) => s.profile);
  const leases = useLeases();
  const charges = useOutstandingCharges();
  const pay = usePay();

  const refreshing = leases.isRefetching || charges.isRefetching;
  const refresh = () => {
    leases.refetch();
    charges.refetch();
  };

  const loading = (leases.isPending || charges.isPending) && !(leases.error || charges.error);
  const failed = leases.error ?? charges.error;
  const hasData = leases.data !== undefined && charges.data !== undefined;

  let content: React.ReactNode;
  if (loading) {
    content = (
      <View className="gap-4">
        <SkeletonCard label={t("common.loading")} lines={4} />
        <SkeletonCard label={t("common.loading")} />
      </View>
    );
  } else if (!hasData) {
    content = <Banner message={`${t("errors.loadFailed")} ${errorText(failed)}`} onRetry={refresh} retryLabel={t("common.retry")} />;
  } else {
    const leaseList = leases.data ?? [];
    const chargeList = charges.data ?? [];
    const summary = summarise(chargeList);
    const groups = groupCharges(chargeList, leaseList);

    if (leaseList.length === 0 && chargeList.length === 0) {
      content = (
        <EmptyState
          icon="call-outline"
          title={t("home.notLinkedTitle")}
          body={t("home.notLinkedBody", { phone: formatPhone(profile?.phone) })}
          action={<Button title={t("home.findPlace")} variant="secondary" onPress={() => router.push("/find")} />}
        />
      );
    } else {
      content = (
        <View className="gap-5">
          {failed ? <Banner message={errorText(failed)} onRetry={refresh} retryLabel={t("common.retry")} /> : null}
          {chargeList.length === 0 ? (
            <EmptyState icon="checkmark-circle-outline" title={t("home.allPaid")} body={t("home.allPaidBody")} />
          ) : (
            <Card tone="navy" accessible accessibilityLabel={t("home.myRent")} className="gap-4 p-6">
              <View className="flex-row items-center justify-between">
                <Text variant="label" className="text-sm text-sky-100">
                  {t("home.totalOwed")}
                </Text>
                <View className="h-9 w-9 items-center justify-center rounded-lg bg-white/10">
                  <Ionicons name="wallet-outline" size={18} color={tokens.color.sky[200]} />
                </View>
              </View>
              {summary.totals.map((total) => (
                <MoneyText key={total.currency} kobo={total.totalKobo} currency={total.currency} variant="display" className="text-white" />
              ))}
              {summary.overdueCount > 0 ? (
                <View className="self-start rounded-pill bg-danger-50 px-3 py-1.5" testID="overdue-highlight">
                  <Text variant="label" className="text-danger-700">
                    {t("home.overdue", {
                      count: summary.overdueCount,
                      amount: summary.totals.map((x) => formatKobo(x.overdueKobo, x.currency)).join(" + "),
                    })}
                  </Text>
                </View>
              ) : null}
              {summary.nextDue ? (
                <View className="gap-1 border-t border-white/10 pt-4">
                  <Text variant="caption" className="text-sky-100">
                    {t("home.nextDue")}
                  </Text>
                  <Text variant="label" className="text-white">
                    {summary.nextDue.description || t(`charges.kind.${summary.nextDue.kind}`)} ·{" "}
                    {t("home.dueOn", { date: formatDate(summary.nextDue.due_date) })}
                  </Text>
                </View>
              ) : null}
            </Card>
          )}

          {pay.error ? <Banner message={pay.error} /> : null}

          {groups.map((g) => (
            <Card key={g.key}>
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <View className="h-10 w-10 items-center justify-center rounded-lg bg-primary-50">
                  <Ionicons name="business-outline" size={20} color={tokens.color.primary[600]} />
                </View>
                <Text variant="label" className="flex-1">
                  {g.landlord}
                </Text>
                {g.overdueCount > 0 ? <Badge status="overdue" /> : null}
              </View>
              <MoneyText kobo={g.totalKobo} currency={g.currency} />
              <Button
                title={groups.length > 1 ? t("home.payLandlord", { landlord: g.landlord }) : t("home.pay", { amount: formatKobo(g.totalKobo, g.currency) })}
                accessibilityHint={t("home.pay", { amount: formatKobo(g.totalKobo, g.currency) })}
                loading={pay.busy}
                loadingLabel={t("pay.starting")}
                onPress={() => pay.start(g.charges.map((c) => c.id))}
              />
              <Button
                title={t("charges.title")}
                variant="ghost"
                onPress={() => router.push({ pathname: "/charges", params: { group: g.key } })}
              />
            </Card>
          ))}

          {leaseList.map((lease) => (
            <LeaseCard key={lease.id} lease={lease} />
          ))}

          <Button title={t("home.seePayments")} variant="secondary" onPress={() => router.push("/payments")} />
          <Button title={t("home.findPlace")} variant="ghost" onPress={() => router.push("/find")} />
        </View>
      );
    }
  }

  return (
    <Screen
      title={profile?.firstName ? t("home.greeting", { name: profile.firstName }) : t("home.myRent")}
      subtitle={t("home.subtitle")}
      onRefresh={refresh}
      refreshing={refreshing}
    >
      {content}
      <Shortcuts hasHome={(leases.data ?? []).some((l) => l.status === "active")} />
      <Text variant="caption" className="-mb-2 font-semibold uppercase text-ink-600" accessibilityRole="header">
        {t("home.more")}
      </Text>
      <EstateCard />
      {(leases.data ?? []).some((l) => l.status === "active") ? <RepairsCard /> : null}
      <BillsCard />
    </Screen>
  );
}

function LeaseCard({ lease }: { lease: MyLease }) {
  const { t } = useTranslation();
  return (
    <Card className="flex-row items-start gap-4">
      <View className="h-11 w-11 items-center justify-center rounded-lg bg-sky-50">
        <Ionicons name="home-outline" size={22} color={tokens.color.primary[600]} />
      </View>
      <View className="flex-1 gap-1">
        <Text variant="caption" className="font-semibold uppercase">
          {t("home.myHome")}
        </Text>
        <Text variant="label">
          {lease.property_name} · {lease.unit_label}
        </Text>
        {lease.property_address ? <Text className="text-ink-600">{lease.property_address}</Text> : null}
        <Text variant="caption">{t("home.landlordLine", { name: lease.landlord })}</Text>
      </View>
    </Card>
  );
}

/** Estate entry: the panic button is one tap away for verified residents; others can join. */
function EstateCard() {
  const { t } = useTranslation();
  const estates = useMyEstates();
  const mine = (estates.data ?? []).find((m) => m.status === "approved") ?? estates.data?.[0];
  return (
    <Card accessibilityLabel={t("estate.homeTitle")}>
      <CardHeading icon="shield-checkmark-outline" title={mine ? mine.estate_name : t("estate.homeTitle")} />
      <Text className="text-ink-600">{mine ? t("estate.homeBody") : t("estate.homeJoinBody")}</Text>
      <Button
        title={mine ? t("estate.open") : t("estate.join")}
        variant={mine ? "primary" : "secondary"}
        onPress={() => router.push(mine ? "/estate" : "/estate/join")}
      />
    </Card>
  );
}

/** Repairs entry for tenants with a home: report a problem, or see my requests. */
function RepairsCard() {
  const { t } = useTranslation();
  return (
    <Card accessibilityLabel={t("repairs.title")}>
      <CardHeading icon="construct-outline" title={t("repairs.homeTitle")} />
      <Text className="text-ink-600">{t("repairs.homeBody")}</Text>
      <Button title={t("repairs.report")} variant="secondary" onPress={() => router.push("/repairs/new")} />
      <Button title={t("repairs.myRequests")} variant="ghost" onPress={() => router.push("/repairs")} />
    </Card>
  );
}

/** Bills entry (the tab bar is full): airtime, data, TV and electricity, one tap each. */
function BillsCard() {
  const { t } = useTranslation();
  return (
    <Card accessibilityLabel={t("bills.title")}>
      <CardHeading icon="flash-outline" title={t("bills.title")} />
      <Text className="text-ink-600">{t("bills.homeBody")}</Text>
      <BillCategoryTiles compact onPick={(category) => router.push({ pathname: "/bills/[category]", params: { category } })} />
      <Button title={t("bills.history")} variant="ghost" onPress={() => router.push("/bills/history")} />
    </Card>
  );
}

/** A card's title with an icon tile. */
function CardHeading({ icon, title }: { icon: keyof typeof Ionicons.glyphMap; title: string }) {
  return (
    <View className="flex-row items-center gap-3">
      <View className="h-10 w-10 items-center justify-center rounded-lg bg-primary-50">
        <Ionicons name={icon} size={20} color={tokens.color.primary[600]} />
      </View>
      <Text variant="heading" className="flex-1" accessibilityRole="header">
        {title}
      </Text>
    </View>
  );
}

/** One-tap shortcuts to the things people do most. */
function Shortcuts({ hasHome }: { hasHome: boolean }) {
  const { t } = useTranslation();
  const items: { key: string; icon: keyof typeof Ionicons.glyphMap; label: string; go: () => void }[] = [
    { key: "charges", icon: "receipt-outline", label: t("home.qaCharges"), go: () => router.push("/charges") },
    ...(hasHome
      ? [{ key: "repair", icon: "construct-outline" as const, label: t("home.qaRepair"), go: () => router.push("/repairs/new") }]
      : []),
    { key: "estate", icon: "shield-checkmark-outline", label: t("home.qaEstate"), go: () => router.push("/estate") },
    {
      key: "bills",
      icon: "phone-portrait-outline",
      label: t("home.qaBills"),
      go: () => router.push({ pathname: "/bills/[category]", params: { category: "airtime" } }),
    },
  ];
  return (
    <View className="gap-3">
      <Text variant="caption" className="font-semibold uppercase text-ink-600" accessibilityRole="header">
        {t("home.shortcuts")}
      </Text>
      <View className="flex-row flex-wrap gap-3">
        {items.map((i) => (
          <Pressable
            key={i.key}
            onPress={i.go}
            accessibilityRole="button"
            accessibilityLabel={i.label}
            className="min-h-[96px] min-w-[44%] flex-1 basis-[44%] items-start justify-between gap-3 rounded-xl border border-surface-line bg-surface-card p-4 active:bg-primary-50"
            style={elevation.sm}
          >
            <View className="h-10 w-10 items-center justify-center rounded-lg bg-primary-50">
              <Ionicons name={i.icon} size={20} color={tokens.color.primary[600]} />
            </View>
            <Text variant="label" className="text-sm">
              {i.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
