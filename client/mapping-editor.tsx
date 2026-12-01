import type { PluginTheme } from "@getpaseo/plugin";
import { SettingsAction, TextInput } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

interface Row {
  id: number;
  key: string;
  value: string;
}

/**
 * Row-per-mapping editor. Rows keep their own order and an empty key while it is
 * being typed; only complete pairs reach the settings draft.
 */
export function MappingEditor({
  theme,
  value,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
  addLabel,
}: {
  theme: PluginTheme;
  value: Record<string, string>;
  onChange(next: Record<string, string>): void;
  keyPlaceholder: string;
  valuePlaceholder: string;
  addLabel: string;
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    Object.entries(value).map(([key, item], index) => ({ id: index, key, value: item })),
  );
  const nextId = useRef(rows.length);

  function emit(next: Row[]) {
    setRows(next);
    const record: Record<string, string> = {};
    for (const row of next) {
      const key = row.key.trim();
      const item = row.value.trim();
      if (key && item) record[key] = item;
    }
    onChange(record);
  }

  const cell = {
    flex: 1,
    minWidth: 60,
    color: theme.colors.foreground,
    backgroundColor: theme.colors.surface1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 13,
  } as const;

  return (
    <View style={{ gap: 8, paddingVertical: 6 }}>
      {rows.map((row) => (
        <View
          key={row.id}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16 }}
        >
          <TextInput
            value={row.key}
            onChangeText={(text) =>
              emit(rows.map((current) => (current.id === row.id ? { ...current, key: text } : current)))
            }
            placeholder={keyPlaceholder}
            placeholderTextColor={theme.colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={cell}
          />
          <TextInput
            value={row.value}
            onChangeText={(text) =>
              emit(rows.map((current) => (current.id === row.id ? { ...current, value: text } : current)))
            }
            placeholder={valuePlaceholder}
            placeholderTextColor={theme.colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={cell}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove mapping ${row.key || row.value || ""}`.trim()}
            onPress={() => emit(rows.filter((current) => current.id !== row.id))}
          >
            <Text style={{ color: theme.colors.statusDanger, fontSize: 18, paddingHorizontal: 4 }}>×</Text>
          </Pressable>
        </View>
      ))}
      <SettingsAction
        label={rows.length === 0 ? addLabel : "Mappings"}
        actionLabel="Add"
        onPress={() => {
          nextId.current += 1;
          emit([...rows, { id: nextId.current, key: "", value: "" }]);
        }}
      />
    </View>
  );
}
