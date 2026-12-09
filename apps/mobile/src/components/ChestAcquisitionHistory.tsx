import { Image, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { History } from 'lucide-react-native';
import { getChestImage } from '../assets/images';
import { useMobileGameStore } from '../stores/useMobileGameStore';
import { usePalette } from '../theme/usePalette';

/** Read only the awarded snapshot, not today's inventory (which may have been sold or synthesized). */
export function ChestAcquisitionHistory() {
    const chestQueue = useMobileGameStore((state) => state.chestQueue);
    const { palette: p } = usePalette();
    const { width, fontScale } = useWindowDimensions();
    const scrollWithPage = width < 360 || fontScale >= 1.5;
    // Match Web's reverse queue order; do not reverse the persisted array itself.
    const opened = chestQueue.filter((chest) => chest.opened).reverse();
    if (!opened.length) return null;

    const card = { borderRadius: 12, borderWidth: 1, borderColor: p.border.default, backgroundColor: p.bg.card };
    const rows = opened.map((chest, index) => {
        const result = chest.equipment?.name ?? (chest.isStarterCharacter ? 'キャラクター獲得' : '—');
        const accent = chest.equipment ? p.rarity[chest.equipment.rarity] : chest.isStarterCharacter ? p.accent.primary : 'transparent';
        return <View key={chest.id} accessible accessibilityLabel={`${chest.label}、${result}`}
            style={{
                flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10,
                borderTopWidth: index === 0 ? 0 : 1, borderTopColor: p.border.default,
                borderStartWidth: 3, borderStartColor: accent,
            }}>
            <Image source={getChestImage(chest.chestType) ?? getChestImage('wood')!} accessible={false}
                resizeMode="contain" style={{ width: 32, height: 32 }} />
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 11, color: p.text.secondary }}>{chest.label}</Text>
                <Text style={{ fontSize: 14, fontWeight: '500', color: p.text.primary }}>{result}</Text>
            </View>
        </View>;
    });

    return <View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8 }}>
            <History size={18} color={p.text.primary} accessible={false} />
            <Text accessibilityRole="header" style={{ flex: 1, fontSize: 16, fontWeight: '600', color: p.text.primary }}>
                獲得履歴 ({opened.length})
            </Text>
        </View>
        {scrollWithPage ? (
            <View testID="chest-acquisition-history" style={card}>{rows}</View>
        ) : (
            <ScrollView testID="chest-acquisition-history" nestedScrollEnabled style={[card, { maxHeight: 320 }]}>
                {rows}
            </ScrollView>
        )}
    </View>;
}
