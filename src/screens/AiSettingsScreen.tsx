import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Chip, Note } from "@/components/PhotoParts";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { TextField } from "@/components/TextField";
import { colors, radius, spacing } from "@/config/theme";
import { useAiSettings } from "@/hooks/usePhotoLogging";
import {
  AiMode,
  AiProvider,
  AiSettings,
  AiTestResult,
  PhotoRetention,
  SaveAiSettings,
  aiKeys,
  aiRepository
} from "@/repositories/aiRepository";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "AiSettings">;

const providers: { value: AiProvider; label: string; baseUrl?: string }[] = [
  { value: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { value: "anthropic", label: "Anthropic", baseUrl: "https://api.anthropic.com" },
  { value: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { value: "openai_compatible", label: "Other OpenAI-compatible" }
];

const retentions: { value: PhotoRetention; label: string }[] = [
  { value: "thumbnail", label: "Thumbnail only" },
  { value: "30_days", label: "30 days" },
  { value: "forever", label: "Forever" }
];

type TestState = { status: "idle" } | { status: "running" } | { status: "done"; result: AiTestResult } | { status: "failed"; message: string };

/** AI for photos (Penpot M2). Each person picks their own model. The API key is stored encrypted on the server. */
export function AiSettingsScreen({ navigation }: Props) {
  const userId = authClient.useSession().data?.user.id;
  const queryClient = useQueryClient();
  const settingsQuery = useAiSettings();
  const saved = settingsQuery.data;

  const [mode, setMode] = useState<AiMode>("off");
  const [provider, setProvider] = useState<AiProvider>("openrouter");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [test, setTest] = useState<TestState>({ status: "idle" });
  const loaded = useRef(false);

  useEffect(() => {
    if (!saved || loaded.current) return;
    loaded.current = true;
    setMode(saved.mode);
    setProvider(saved.provider ?? "openrouter");
    setBaseUrl(saved.baseUrl ?? "");
    setModel(saved.model ?? "");
  }, [saved]);

  function store(next: AiSettings) {
    queryClient.setQueryData(aiKeys.settings(userId), next);
  }

  function input(photoRetention: PhotoRetention): SaveAiSettings {
    if (mode === "off") return { mode, photoRetention };
    if (mode === "server_model") return { mode, baseUrl: baseUrl.trim(), model: model.trim(), photoRetention };
    return {
      mode,
      provider,
      ...(provider === "openai_compatible" ? { baseUrl: baseUrl.trim() } : {}),
      model: model.trim(),
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      photoRetention
    };
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    setMessage(undefined);
    setTest({ status: "idle" });
    try {
      const next = await aiRepository.saveSettings(input(saved?.photoRetention ?? "thumbnail"));
      store(next);
      setApiKey("");
      setMessage({ text: next.mode === "off" ? "Photo logging is off." : "Saved. Test it with the sample photo.", error: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "That did not save. Try again.", error: true });
    } finally {
      setSaving(false);
    }
  }

  /** Keeping photos is saved at once, with the settings already on the server. */
  async function changeRetention(photoRetention: PhotoRetention) {
    if (!saved || saving || photoRetention === saved.photoRetention) return;
    setSaving(true);
    setMessage(undefined);
    try {
      const body: SaveAiSettings =
        saved.mode === "server_model" && saved.baseUrl && saved.model
          ? { mode: "server_model", baseUrl: saved.baseUrl, model: saved.model, photoRetention }
          : saved.mode === "own_key" && saved.provider && saved.model
            ? {
                mode: "own_key",
                provider: saved.provider,
                model: saved.model,
                ...(saved.provider === "openai_compatible" && saved.baseUrl ? { baseUrl: saved.baseUrl } : {}),
                photoRetention
              }
            : { mode: "off", photoRetention };
      store(await aiRepository.saveSettings(body));
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "That did not save. Try again.", error: true });
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    setTest({ status: "running" });
    try {
      setTest({ status: "done", result: await aiRepository.test() });
    } catch (error) {
      setTest({ status: "failed", message: error instanceof Error ? error.message : "The test did not finish." });
    }
  }

  if (!saved) {
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title="AI for photos" onBack={() => navigation.goBack()} />
        {settingsQuery.isError ? (
          <AppText accessibilityRole="alert" color={colors.muted}>Your AI settings did not load. Check your connection and try again.</AppText>
        ) : (
          <ActivityIndicator color={colors.primary} />
        )}
      </Screen>
    );
  }

  const providerInfo = providers.find((option) => option.value === provider);
  const keyHint = saved.keySaved && saved.mode === "own_key" && saved.provider === provider && saved.keyLast4
    ? `Key saved, ends in …${saved.keyLast4}. Leave empty to keep it.`
    : undefined;
  const dirty =
    mode !== saved.mode ||
    (mode !== "off" && (model.trim() !== (saved.model ?? "") || apiKey.trim() !== "")) ||
    (mode === "own_key" && provider !== saved.provider) ||
    ((mode === "server_model" || (mode === "own_key" && provider === "openai_compatible")) && baseUrl.trim() !== (saved.baseUrl ?? ""));

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="AI for photos" onBack={() => navigation.goBack()} />

      <View style={styles.options} accessibilityRole="radiogroup">
        <ModeCard icon="ban-outline" title="Off" detail="Search, barcode and quick add only" selected={mode === "off"} onPress={() => setMode("off")} />
        <ModeCard icon="hardware-chip-outline" title="A model on my server" detail="Ollama or any OpenAI-compatible server" selected={mode === "server_model"} onPress={() => setMode("server_model")} />
        <ModeCard icon="key-outline" title="My own API key" detail="OpenRouter, Anthropic, OpenAI or other" selected={mode === "own_key"} onPress={() => setMode("own_key")} />
        <ModeCard icon="cloud-outline" title="Included with hosted" detail="Comes with the hosted plan" selected={false} disabled />
      </View>

      {mode === "server_model" ? (
        <Card style={styles.form}>
          <View style={styles.form}>
            <TextField label="Base URL" value={baseUrl} onChangeText={setBaseUrl} placeholder="http://localhost:11434/v1" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
            <TextField label="Model" value={model} onChangeText={setModel} placeholder="A model that can read images" autoCapitalize="none" autoCorrect={false} />
            <AppText variant="small" color={colors.muted}>No key is sent. The server calls this address directly.</AppText>
          </View>
        </Card>
      ) : null}

      {mode === "own_key" ? (
        <Card style={styles.form}>
          <View style={styles.form}>
            <Overline>Provider</Overline>
            <View style={styles.chips}>
              {providers.map((option) => (
                <Chip key={option.value} label={option.label} selected={provider === option.value} onPress={() => setProvider(option.value)} />
              ))}
            </View>
            {providerInfo?.baseUrl ? (
              <AppText variant="small" color={colors.muted}>{`Photos go to ${providerInfo.baseUrl}`}</AppText>
            ) : (
              <TextField label="Base URL" value={baseUrl} onChangeText={setBaseUrl} placeholder="https://example.test/v1" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
            )}
            <TextField label="Model" value={model} onChangeText={setModel} placeholder="A model that can read images" autoCapitalize="none" autoCorrect={false} />
            <TextField
              label="API key"
              value={apiKey}
              onChangeText={setApiKey}
              placeholder={keyHint ? "Key saved" : provider === "openai_compatible" ? "Only if your server needs one" : "Paste your API key"}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
            {keyHint ? <AppText variant="small" color={colors.muted}>{keyHint}</AppText> : null}
            <AppText variant="small" color={colors.muted}>The key is stored encrypted on your server. It is never shown again.</AppText>
          </View>
        </Card>
      ) : null}

      {message ? (
        <AppText accessibilityRole={message.error ? "alert" : undefined} color={message.error ? colors.danger : colors.successDeep} weight="700">
          {message.text}
        </AppText>
      ) : null}
      {dirty ? <Button label={saving ? "Saving…" : "Save"} onPress={() => void save()} disabled={saving} /> : null}

      {!dirty && saved.ready ? (
        <TestCard state={test} onRun={() => void runTest()} />
      ) : null}

      <View style={styles.section}>
        <Overline>What the model gets</Overline>
        <Card style={styles.facts}>
          <Fact ok text="The photo, shrunk, with location removed" />
          <Fact ok text="The meal name and your usual portions" />
          <Fact ok={false} text="Never your name, weight, goals or diary" />
        </Card>
      </View>

      <View style={styles.section}>
        <Overline>Keep meal photos</Overline>
        <View style={styles.chips}>
          {retentions.map((option) => (
            <Chip
              key={option.value}
              label={option.label}
              selected={saved.photoRetention === option.value}
              onPress={() => void changeRetention(option.value)}
              style={styles.retention}
            />
          ))}
        </View>
        <AppText variant="small" color={colors.muted}>Kept on your server. The AI provider only gets the shrunk photo.</AppText>
      </View>
    </Screen>
  );
}

function ModeCard({
  icon,
  title,
  detail,
  selected,
  onPress,
  disabled
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  detail: string;
  selected: boolean;
  onPress?: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={title}
      accessibilityState={{ checked: selected, disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
    >
      <Card style={[styles.mode, selected ? styles.modeSelected : null, disabled ? styles.modeDisabled : null]}>
        <Ionicons name={icon} size={22} color={disabled ? colors.subtle : colors.primaryDeep} />
        <View style={styles.flex}>
          <AppText weight="700" color={disabled ? colors.muted : colors.ink}>{title}</AppText>
          <AppText variant="small" color={colors.muted}>{detail}</AppText>
        </View>
        {disabled ? (
          <View style={styles.later}>
            <AppText variant="tiny" weight="700" color={colors.muted}>Later</AppText>
          </View>
        ) : (
          <Ionicons name={selected ? "checkmark-circle" : "ellipse-outline"} size={24} color={selected ? colors.primary : colors.subtle} />
        )}
      </Card>
    </Pressable>
  );
}

function TestCard({ state, onRun }: { state: TestState; onRun: () => void }) {
  if (state.status === "done") {
    const { seconds, found, matched, allUsda } = state.result;
    const matchLine = matched === found
      ? allUsda ? "all matched to USDA" : "all matched to the food database"
      : `${matched} matched to the food database`;
    return (
      <Note icon="checkmark" tone="good">
        <AppText weight="700" color={colors.successDeep}>{`Test photo read in ${seconds} s`}</AppText>
        <AppText variant="small" color={colors.successDeep}>{`${found} ${found === 1 ? "food" : "foods"} found, ${matchLine}`}</AppText>
      </Note>
    );
  }
  return (
    <View style={styles.section}>
      {state.status === "failed" ? (
        <Note icon="alert-circle-outline" tone="warn">
          <AppText accessibilityRole="alert" weight="700" color={colors.primaryDeep}>{state.message}</AppText>
        </Note>
      ) : null}
      <Button
        label={state.status === "running" ? "Reading the test photo…" : "Test with a sample photo"}
        variant="secondary"
        icon="image-outline"
        onPress={onRun}
        disabled={state.status === "running"}
      />
    </View>
  );
}

function Fact({ ok, text }: { ok: boolean; text: string }) {
  return (
    <View style={styles.fact}>
      <Ionicons name={ok ? "checkmark" : "close"} size={18} color={ok ? colors.success : colors.danger} />
      <AppText weight={ok ? "400" : "700"}>{text}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  options: { gap: spacing.md },
  mode: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  modeSelected: { borderColor: colors.primary, borderWidth: 1.5 },
  modeDisabled: { opacity: 0.8 },
  later: { paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.badge, backgroundColor: colors.surfaceRaised },
  form: { gap: spacing.md },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  section: { gap: spacing.sm },
  facts: { gap: spacing.sm },
  fact: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  retention: { flexGrow: 1 }
});
