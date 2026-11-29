import { useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useMutation, useQuery } from "convex/react";
import { Feather } from "@expo/vector-icons";
import { api } from "@inkmark/backend/convex/_generated/api";
import type { Id } from "@inkmark/backend/convex/_generated/dataModel";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../src/theme";
import { haptics } from "../src/haptics";
import { relativeTime } from "../src/time";
import { dialog } from "../src/components/dialog";
import { PressableScale } from "../src/components/pressable-scale";

type TrashItem = {
  _id: Id<"trash">;
  title: string;
  deletedAt: number;
  kind: "note" | "series";
  expiresAt: number;
};

export default function TrashScreen() {
  const { colors, radii, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const items = useQuery(api.trash.list, {});
  const restore = useMutation(api.trash.restore);
  const remove = useMutation(api.trash.remove);
  const empty = useMutation(api.trash.empty);
  const [now] = useState(() => Date.now());

  async function handleRestore(item: TrashItem) {
    try {
      const result = await restore({ id: item._id });
      haptics.select();
      router.push(result.kind === "note" ? `/notes/${result.id}` : `/library/${result.id}`);
    } catch {
      dialog.alert("Couldn't restore", "Please try again.");
    }
  }

  function confirmDelete(item: TrashItem) {
    dialog.alert("Delete forever?", `“${item.title}” will be deleted forever.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void remove({ id: item._id }) },
    ]);
  }

  function confirmEmpty() {
    dialog.alert(
      "Empty Trash?",
      "Everything in Trash will be deleted forever. This can't be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Empty Trash",
          style: "destructive",
          onPress: async () => {
            while ((await empty({})) >= 200) {}
            haptics.success();
          },
        },
      ],
    );
  }

  if (items === undefined) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.paper, alignItems: "center" }}>
        <ActivityIndicator color={colors.muted} style={{ marginTop: 40 }} />
      </View>
    );
  }

  return (
    <FlatList
      style={{ backgroundColor: colors.paper }}
      contentContainerStyle={{ padding: 20, gap: 10, paddingBottom: insets.bottom + 24 }}
      data={items}
      keyExtractor={(item) => item._id}
      ListHeaderComponent={
        <View style={{ marginBottom: items.length > 0 ? 6 : 0 }}>
          <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>
            Items are deleted forever 30 days after you move them here.
          </Text>
          {items.length > 0 ? (
            <Pressable
              onPress={confirmEmpty}
              accessibilityRole="button"
              accessibilityLabel="Empty Trash"
              style={{ alignSelf: "flex-end" }}
            >
              <Text style={{ color: colors.destructive, fontSize: 15, fontWeight: "600" }}>
                Empty Trash
              </Text>
            </Pressable>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        <View style={{ alignItems: "center", marginTop: 60 }}>
          <Feather name="trash-2" size={28} color={colors.muted} />
          <Text style={[typography.display, { color: colors.ink, fontSize: 17, marginTop: 10 }]}>
            Trash is empty
          </Text>
          <Text style={{ color: colors.muted, fontSize: 13, marginTop: 4 }}>
            Deleted notes and series stay here for 30 days.
          </Text>
        </View>
      }
      renderItem={({ item }) => {
        const daysLeft = Math.max(0, Math.ceil((item.expiresAt - now) / 86400000));
        const daysLabel = daysLeft === 1 ? "1 day left" : `${daysLeft} days left`;
        return (
          <View
            accessibilityLabel={`${item.title}, deleted ${relativeTime(item.deletedAt)}`}
            style={[
              styles.row,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.card,
              },
            ]}
          >
            <Feather
              name={item.kind === "note" ? "file-text" : "book-open"}
              size={18}
              color={colors.muted}
            />
            <View style={styles.flex}>
              <Text
                numberOfLines={1}
                style={{ fontSize: 15, fontWeight: "600", color: colors.ink }}
              >
                {item.title}
              </Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                Deleted {relativeTime(item.deletedAt)} · {daysLabel}
              </Text>
            </View>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`Restore ${item.title}`}
              onPress={() => void handleRestore(item)}
              style={[styles.restore, { borderColor: colors.border, borderRadius: 17 }]}
            >
              <Text style={{ fontSize: 14, fontWeight: "600", color: colors.ink }}>Restore</Text>
            </PressableScale>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Delete forever"
              onPress={() => confirmDelete(item)}
              style={[styles.deleteButton, { borderRadius: radii.controls }]}
            >
              <Feather name="x" size={18} color={colors.muted} />
            </PressableScale>
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderWidth: 1,
  },
  flex: { flex: 1 },
  restore: {
    paddingHorizontal: 12,
    height: 34,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  deleteButton: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
});
