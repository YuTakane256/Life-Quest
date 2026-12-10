import { useRef } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { ChevronRight, RotateCcw, Skull, Trophy } from 'lucide-react-native';
import { ENEMY_IMAGE_KEYS, getMapForStage, type BattleAction, type BattleTurnLog } from '@life-quest/core/battle';
import { getUnlockedBattleSkills } from '@life-quest/core/battleSkills';
import { getHpDisplayState } from '@life-quest/core/hp';
import { getHpBarA11y } from '@life-quest/core/progressA11y';
import type { AvatarId } from '@life-quest/core/gameState';
import type { ThemePalette } from '@life-quest/core/designTokens';
import type { ActiveMobileBattle } from '../stores/useMobileGameStore';
import type { CloudBattleResolveState } from '../hooks/useCloudBattleResolve';
import { AVATAR_IMAGES } from '../assets/images';
import { getEnemyImage } from '../assets/mapImages';
import { getBattleResultView } from '../screens/battleScreenModel';
import { usePalette } from '../theme/usePalette';

const EARLIER_LOG_BATCH_SIZE = 8;

export function BattleOverview({ battle, avatar, busy, resolveState, granted, expandedLogStart, onLogStartChange, onAction, onStart, onMap, onRetryResolve }: {
    battle: ActiveMobileBattle;
    avatar: AvatarId;
    busy: boolean;
    resolveState: CloudBattleResolveState;
    granted: boolean | null;
    expandedLogStart: number | null;
    onLogStartChange: (index: number | null) => void;
    onAction: (action: BattleAction) => void;
    onStart: (stage: number) => void;
    onMap: () => void;
    onRetryResolve: () => void;
}) {
    const { palette: p } = usePalette();
    const s = createStyles(p);
    const { width, fontScale } = useWindowDimensions();
    const compactBattle = width < 360 || fontScale >= 1.5;
    const logRef = useRef<ScrollViewInstance>(null);
    const { actors, state } = battle;
    const ongoing = state.outcome === 'ongoing';
    const victory = state.outcome === 'victory';
    const skills = getUnlockedBattleSkills(actors.playerLevel);
    const enemyImage = getEnemyImage(ENEMY_IMAGE_KEYS[battle.stage]);
    const result = getBattleResultView({ outcome: state.outcome, rewardMode: battle.rewardMode,
        attemptId: battle.battleAttemptId, resolveState, granted, xpReward: actors.enemy.xpReward, stage: battle.stage, busy });
    const latestLogIndex = Math.max(0, state.logs.length - 1);
    // Keep the first expanded entry stable when automatic turns append new logs.
    const firstLogIndex = Math.min(expandedLogStart ?? latestLogIndex, latestLogIndex);
    const renderLog = (entry: BattleTurnLog, index: number) => (
        <Text key={`${entry.turn}-${index}`} style={s.logLine} accessibilityLabel={`ターン ${entry.turn}: ${entry.message}`}>
            <Text style={s.logTurn}>[{entry.turn}] </Text>{entry.message}
        </Text>
    );

    const resultCard = !ongoing && (
        <View style={[s.result, { borderColor: victory ? p.accent.gold : p.text.danger }]}>
            {victory ? <Trophy size={compactBattle ? 32 : 48} color={p.accent.gold} style={s.resultIcon} /> : <Skull size={compactBattle ? 32 : 48} color={p.text.danger} style={s.resultIcon} />}
            <Text style={[s.resultTitle, { color: victory ? p.accent.gold : p.text.danger }]} accessibilityRole="header">{victory ? '勝利！' : '敗北...'}</Text>
            {compactBattle && <Text style={s.resultStage}>ステージ {battle.stage}</Text>}
            <Text style={[s.resultMessage, battle.rewardMode === 'cloud' && resolveState === 'error' && s.enemyName]} accessibilityLiveRegion="polite">{result.message}</Text>
            {result.canResend && (
                <Pressable accessibilityRole="button" accessibilityLabel="バトル結果の同期を再送する" onPress={onRetryResolve}
                    style={({ pressed }) => [s.resend, compactBattle && s.next, compactBattle && s.fullResend, pressed && s.disabled]}>
                    <Text style={compactBattle ? s.nextLabel : s.resendLabel}>再送</Text>
                </Pressable>
            )}
            <View style={[s.resultActions, compactBattle && s.column]}>
                <Pressable accessibilityRole="button" accessibilityLabel={victory ? result.nextLabel : 'リトライ'}
                    disabled={!result.canContinue} accessibilityState={{ disabled: !result.canContinue }}
                    onPress={() => onStart(victory ? result.nextStage : battle.stage)}
                    style={({ pressed }) => [s.next, !compactBattle && s.nextInRow, (!result.canContinue || pressed) && s.disabled]}>
                    {victory ? <ChevronRight size={18} color="#fff" /> : <RotateCcw size={18} color="#fff" />}
                    <Text style={s.nextLabel}>{victory ? result.nextLabel : 'リトライ'}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="マップへ" accessibilityState={{ disabled: !result.canContinue }}
                    disabled={!result.canContinue} onPress={onMap} style={({ pressed }) => [s.back, (!result.canContinue || pressed) && s.disabled]}>
                    <Text style={[s.backLabel, compactBattle && s.compactBackLabel]}>マップへ</Text>
                </Pressable>
            </View>
        </View>
    );

    const playerHp = getHpDisplayState(state.playerHp, actors.player.maxHp);
    const skillsCard = ongoing && skills.length > 0 && (
        <View style={s.skillsCard}>
            <View style={[s.skillsHeader, compactBattle && s.compactSkillsHeader]}>
                <Text style={[s.smallHeading, compactBattle && s.compactSkillsHeading]} accessibilityRole="header">スキル</Text>
                {compactBattle && (
                    <Text style={s.skillHp} accessibilityLabel={`自分のHP ${playerHp.current} / ${playerHp.max}`}>
                        HP {playerHp.current} / {playerHp.max}
                    </Text>
                )}
                {state.guardTurnsRemaining > 0 && <Text style={[s.guard, compactBattle && s.compactGuard]}>防御 {state.guardTurnsRemaining}T</Text>}
            </View>
            <View style={[s.skillRow, compactBattle && s.column]}>
                {skills.map((skill) => {
                    const cooldown = state.skillCooldowns[skill.id] ?? 0;
                    const disabled = busy || cooldown > 0;
                    const tone = skill.type === 'damage' ? p.accent.rose : skill.type === 'heal' ? p.accent.emerald : p.accent.sky;
                    const nameColor = compactBattle ? (disabled ? p.text.secondary : p.text.primary) : (cooldown > 0 ? p.text.muted : tone);
                    return (
                        <Pressable key={skill.id} accessibilityRole="button" accessibilityLabel={`${skill.name}${cooldown > 0 ? ` クールダウン${cooldown}` : ''}`}
                            accessibilityHint={skill.description} accessibilityState={{ disabled }} disabled={disabled}
                            onPress={() => onAction({ type: 'skill', skillId: skill.id })}
                            style={({ pressed }) => [s.skill, compactBattle && s.wideSkill,
                                { borderColor: cooldown > 0 ? p.border.default : tone },
                                compactBattle && disabled && s.compactDisabledSkill,
                                (pressed || (!compactBattle && disabled)) && s.disabled]}>
                            <Text style={s.skillEmoji} allowFontScaling={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                                {skill.type === 'damage' ? '⚔️' : skill.type === 'heal' ? '💚' : '🛡️'}
                            </Text>
                            <View style={[s.skillDetails, compactBattle && s.wideSkillDetails]}>
                                <Text style={[s.skillName, compactBattle && s.startAligned, { color: nameColor }]}>{skill.name}</Text>
                                <Text style={[s.cooldown, compactBattle && s.compactCooldown]}>{cooldown > 0 ? `あと${cooldown}T` : '使用可'}</Text>
                            </View>
                        </Pressable>
                    );
                })}
                {!compactBattle && Array.from({ length: Math.max(0, 3 - skills.length) }, (_, index) => (
                    <View key={`locked-skill-slot-${index}`} style={s.skillSlot} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                ))}
            </View>
        </View>
    );

    return (
        <View>
            {compactBattle && resultCard}
            {compactBattle && skillsCard}
            <Text style={s.title} accessibilityRole="header">⚔️ {getMapForStage(battle.stage).name} — ステージ {battle.stage}: {actors.enemy.name}</Text>
            <View style={[s.actors, compactBattle && s.column]}>
                <View style={[s.actorCard, compactBattle && s.wideActorCard]}>
                    <View style={[s.portrait, compactBattle && s.smallPortrait, { backgroundColor: p.accent.primary,
                        experimental_backgroundImage: `linear-gradient(135deg, ${p.accent.primary}, ${p.accent.secondary})` }]}>
                        <Image source={AVATAR_IMAGES[avatar]} style={s.heroImage} resizeMode="cover" accessibilityLabel={actors.playerName} />
                    </View>
                    <View style={compactBattle && s.actorDetails}>
                        <Text style={[s.actorName, compactBattle && s.startAligned]} numberOfLines={compactBattle ? undefined : 1}>
                            {actors.playerName} <Text style={s.level}>Lv.{actors.playerLevel}</Text>
                        </Text>
                        <BattleHp label={`${actors.playerName} のHP`} current={state.playerHp} max={actors.player.maxHp}
                            enemy={false} compact={compactBattle} palette={p} />
                    </View>
                </View>
                <View style={[s.actorCard, compactBattle && s.wideActorCard]}>
                    <View style={[s.portrait, compactBattle && s.smallPortrait]}>
                        {enemyImage ? <Image source={enemyImage} style={s.enemyImage} resizeMode="contain" accessibilityLabel={actors.enemy.name} />
                            : <Text style={s.unknownEnemy} allowFontScaling={false}>❓</Text>}
                    </View>
                    <View style={compactBattle && s.actorDetails}>
                        <Text style={[s.actorName, s.enemyName, compactBattle && s.startAligned]}>{actors.enemy.name}</Text>
                        <BattleHp label={`${actors.enemy.name} のHP`} current={state.enemyHp} max={actors.enemy.maxHp}
                            enemy compact={compactBattle} palette={p} />
                    </View>
                </View>
            </View>

            {!compactBattle && skillsCard}

            {!compactBattle && (
                <ScrollView ref={logRef} style={[s.log, ongoing ? s.ongoingLog : s.finishedLog]} nestedScrollEnabled accessibilityLabel="バトルログ"
                    onContentSizeChange={() => logRef.current?.scrollToEnd({ animated: false })}>
                    {state.logs.map(renderLog)}
                </ScrollView>
            )}

            {!compactBattle && resultCard}
            {compactBattle && (
                <View style={[s.log, s.logCard]}>
                    <Text style={s.logHeading} accessibilityRole="header">バトルログ</Text>
                    {firstLogIndex > 0 && (
                        <Pressable accessibilityRole="button" accessibilityLabel="以前のバトルログを表示"
                            onPress={() => onLogStartChange(Math.max(0, firstLogIndex - EARLIER_LOG_BATCH_SIZE))}
                            style={({ pressed }) => [s.logButton, pressed && s.disabled]}>
                            <Text style={s.logButtonLabel}>以前のログを表示</Text>
                        </Pressable>
                    )}
                    {firstLogIndex < latestLogIndex && (
                        <Pressable accessibilityRole="button" accessibilityLabel="最新のバトルログだけ表示"
                            onPress={() => onLogStartChange(null)} style={({ pressed }) => [s.logButton, pressed && s.disabled]}>
                            <Text style={s.logButtonLabel}>最新のログだけ表示</Text>
                        </Pressable>
                    )}
                    {state.logs.length > 0
                        ? state.logs.slice(firstLogIndex).map((entry, index) => renderLog(entry, firstLogIndex + index))
                        : <Text style={s.logLine}>まだバトルログがありません。</Text>}
                </View>
            )}
        </View>
    );
}

function BattleHp({ label, current, max, enemy, compact, palette: p }: { label: string; current: number; max: number; enemy: boolean; compact: boolean; palette: ThemePalette }) {
    const s = createStyles(p);
    const hp = getHpDisplayState(current, max);
    const a11y = getHpBarA11y(current, max);
    return (
        <View style={[s.hpRow, compact && s.hpColumn]}>
            <View style={[s.hpTrack, compact && s.fullHpTrack]} accessibilityRole={a11y.max > 0 ? 'progressbar' : undefined} accessibilityLabel={label}
                accessibilityValue={a11y.max > 0 ? { min: 0, max: a11y.max, now: a11y.current, text: a11y.text } : undefined}>
                <View style={[s.hpFill, { width: `${hp.ratio * 100}%`, backgroundColor: enemy || hp.ratio <= 0.3 ? p.text.danger : p.accent.emerald }]} />
            </View>
            <Text style={s.hpNumber} accessibilityElementsHidden>{hp.current}</Text>
        </View>
    );
}

function createStyles(p: ThemePalette) {
    return StyleSheet.create({
        column: { flexDirection: 'column' },
        startAligned: { textAlign: 'auto' },
        title: { color: p.text.primary, fontSize: 20, lineHeight: 28, fontWeight: '700', marginBottom: 16 },
        actors: { flexDirection: 'row', gap: 16, marginBottom: 16 },
        actorCard: { flex: 1, minWidth: 0, padding: 16, borderRadius: 12, borderWidth: 1, borderColor: p.border.default, backgroundColor: p.bg.card },
        wideActorCard: { flex: 0, flexDirection: 'row', alignItems: 'center', gap: 12 },
        actorDetails: { flex: 1, minWidth: 0 },
        portrait: { width: 112, maxWidth: '100%', aspectRatio: 1, alignSelf: 'center', borderRadius: 8, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: p.bg.secondary, marginBottom: 8 },
        smallPortrait: { flexShrink: 0, width: 64, marginBottom: 0 },
        heroImage: { width: '100%', height: '100%' },
        enemyImage: { width: 96, maxWidth: '100%', aspectRatio: 1 },
        unknownEnemy: { fontSize: 48 },
        actorName: { color: p.text.primary, fontSize: 14, fontWeight: '700', lineHeight: 20, textAlign: 'center', marginBottom: 4 },
        level: { color: p.accent.gold },
        enemyName: { color: p.text.danger },
        hpRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
        hpColumn: { flexDirection: 'column', alignItems: 'stretch', gap: 2 },
        hpTrack: { flex: 1, height: 12, borderRadius: 999, overflow: 'hidden', backgroundColor: p.bg.secondary },
        fullHpTrack: { flex: 0 },
        hpFill: { height: '100%', borderRadius: 999 },
        hpNumber: { color: p.text.primary, fontSize: 14, lineHeight: 20, fontWeight: '700', minWidth: 40, textAlign: 'right' },
        skillsCard: { backgroundColor: p.bg.card, borderColor: p.border.default, borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 16 },
        skillsHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
        compactSkillsHeader: { flexWrap: 'wrap', alignItems: 'baseline' },
        compactSkillsHeading: { flex: 0, flexShrink: 1 },
        skillHp: { color: p.text.primary, fontSize: 12, lineHeight: 16, flexShrink: 1 },
        smallHeading: { color: p.text.primary, fontSize: 14, fontWeight: '700', flex: 1 },
        guard: { color: '#fff', backgroundColor: p.accent.sky, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, fontSize: 10 },
        compactGuard: { color: p.text.primary, backgroundColor: p.bg.secondary },
        skillRow: { flexDirection: 'row', gap: 8 },
        skillSlot: { flex: 1, minWidth: 0 },
        skill: { flex: 1, minWidth: 0, minHeight: 64, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 8, gap: 4, justifyContent: 'center', alignItems: 'center', borderWidth: 1, backgroundColor: p.bg.secondary },
        wideSkill: { flex: 0, flexDirection: 'row', gap: 10, paddingHorizontal: 12 },
        skillDetails: { alignItems: 'center', gap: 4, minWidth: 0 },
        compactDisabledSkill: { backgroundColor: p.bg.cardHover },
        wideSkillDetails: { flex: 1, alignItems: 'flex-start' },
        skillEmoji: { fontSize: 16 },
        skillName: { fontSize: 11, lineHeight: 14, fontWeight: '700', textAlign: 'center' },
        cooldown: { color: p.text.muted, fontSize: 10 },
        compactCooldown: { color: p.text.secondary },
        log: { padding: 16, borderRadius: 12, borderWidth: 1, borderColor: p.border.default, backgroundColor: p.bg.card, marginBottom: 16 },
        ongoingLog: { height: 208 },
        finishedLog: { height: 128 },
        logCard: { gap: 8 },
        logHeading: { color: p.text.primary, fontSize: 14, lineHeight: 20, fontWeight: '700' },
        logButton: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: p.bg.secondary },
        logButtonLabel: { color: p.text.primary, fontSize: 12, lineHeight: 18, fontWeight: '700', textAlign: 'center' },
        logLine: { color: p.text.secondary, fontSize: 14, lineHeight: 20, paddingVertical: 4 },
        logTurn: { color: p.text.muted },
        result: { borderRadius: 12, borderWidth: 2, backgroundColor: p.bg.card, padding: 20, marginBottom: 16 },
        resultIcon: { alignSelf: 'center', marginBottom: 8 },
        resultTitle: { fontSize: 20, lineHeight: 28, fontWeight: '700', textAlign: 'center', marginBottom: 4 },
        resultStage: { color: p.text.secondary, fontSize: 12, lineHeight: 18, textAlign: 'center', marginBottom: 4 },
        resultMessage: { color: p.text.secondary, fontSize: 14, lineHeight: 20, textAlign: 'center', marginBottom: 16 },
        resend: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', marginBottom: 8 },
        fullResend: { alignSelf: 'stretch' },
        resendLabel: { color: p.accent.primary, fontSize: 14, textDecorationLine: 'underline' },
        resultActions: { flexDirection: 'row', gap: 8 },
        next: { flexDirection: 'row', minWidth: 0, alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingHorizontal: 12, paddingVertical: 12, borderRadius: 8, backgroundColor: p.accent.primary },
        nextInRow: { flex: 1 },
        nextLabel: { color: '#fff', fontSize: 16, fontWeight: '500', flexShrink: 1, textAlign: 'center' },
        back: { minWidth: 0, flexShrink: 1, minHeight: 48, paddingHorizontal: 20, paddingVertical: 12, justifyContent: 'center', alignItems: 'center', borderRadius: 8, backgroundColor: p.bg.secondary },
        backLabel: { color: p.text.muted, fontSize: 16, textAlign: 'center' },
        compactBackLabel: { color: p.text.primary },
        disabled: { opacity: 0.45 },
    });
}
