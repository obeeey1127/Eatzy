/**
 * P21 智能买菜清单（大厨在菜市场里单手操作的页面）。
 *
 * 三个体验约束：
 *  1) 一屏看清「买什么、买多少」：合并总量 + 双单位并存（2 个 + 150 g）+ 来源菜品；
 *  2) 勾一下就落库，但给一个可撤销的提示条，防止手抖买错；
 *  3) 常备调料默认折叠成「家里已有」，不占菜市场的注意力。
 * 全部买齐后主行动变成「进入厨房开始做菜」，把流程推到 P22。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Animated,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  Beef,
  Check,
  ChevronDown,
  ChevronUp,
  Clipboard,
  Droplets,
  Flame,
  Leaf,
  MoreHorizontal,
  Plus,
  Share2,
  ShoppingBag,
} from 'lucide-react-native';
import {
  INGREDIENT_CATEGORY_LABELS,
  formatErrandCarryText,
  type IngredientCategory,
  type ShoppingListItem,
} from '@eatzy/shared';

import {
  BottomSheet,
  Button,
  Card,
  DiningMetaBar,
  EmptyState,
  StackScaffold,
  TagBadge,
} from '../../../src/components';
import { mealSlotLabel } from '../../../src/services/mock-data';
import {
  selectOrderById,
  selectShoppingSyncPending,
  useAppStore,
} from '../../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../../../src/theme/tokens';

function renderCategoryIcon(category: IngredientCategory, color: string) {
  if (category === 'MAIN') {
    return <Beef size={15} strokeWidth={1.75} color={color} />;
  }
  if (category === 'AUXILIARY') {
    return <Leaf size={15} strokeWidth={1.75} color={color} />;
  }
  return <Droplets size={15} strokeWidth={1.75} color={color} />;
}

/**
 * 撤销窗口取 5 秒而不是 0.5 秒：
 * 0.5 秒在菜市场里根本来不及反应（还要摘手套），5 秒既能救回误触，也不至于挡住下一步。
 */
const UNDO_WINDOW_MS = 5000;

interface UndoState {
  itemId: string;
  name: string;
  /** 撤销时要把 isBought 改回这个值 */
  restoreTo: boolean;
}

export default function ShoppingListScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ orderId?: string }>();
  const orderId = params.orderId ?? '';

  const order = useAppStore((state) => selectOrderById(state, orderId));
  const familyName = useAppStore(
    (state) => state.families.find((family) => family.id === state.activeFamilyId)?.name ?? '家里',
  );
  const list = useAppStore((state) => state.shoppingListByOrder[orderId] ?? null);
  const loadShoppingList = useAppStore((state) => state.loadShoppingList);
  const toggleShoppingItem = useAppStore((state) => state.toggleShoppingItem);
  const toggleShoppingItemPantry = useAppStore((state) => state.toggleShoppingItemPantry);
  const markAllShoppingBought = useAppStore((state) => state.markAllShoppingBought);
  const addManualShoppingItem = useAppStore((state) => state.addManualShoppingItem);
  const showToast = useAppStore((state) => state.showToast);

  const [pantryOpen, setPantryOpen] = useState(false);
  const [undo, setUndo] = useState<UndoState | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualAmount, setManualAmount] = useState('');
  const [manualCategory, setManualCategory] = useState<IngredientCategory>('AUXILIARY');
  const [saving, setSaving] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [includeBought, setIncludeBought] = useState(false);
  const [includePantry, setIncludePantry] = useState(false);
  /** v2.4 顺路带菜：多选模式 + 已选条目 */
  const [errandMode, setErrandMode] = useState(false);
  const [errandIds, setErrandIds] = useState<string[]>([]);
  /** v2.4 离线打勾待同步条数（0 时不显示徽标） */
  const syncPending = useAppStore((state) => selectShoppingSyncPending(state, orderId));
  const flushShoppingSyncQueue = useAppStore((state) => state.flushShoppingSyncQueue);
  const [refreshing, setRefreshing] = useState(false);

  const pantryOpacity = useRef(new Animated.Value(0)).current;
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void loadShoppingList(orderId);
  }, [orderId, loadShoppingList]);

  /**
   * v2.4：进入买菜清单页 + 下拉刷新都要顺带重放离线队列。
   * 菜市场里信号断续，用户回来看一眼清单就是最自然的重试时机。
   */
  useEffect(() => {
    void flushShoppingSyncQueue();
  }, [flushShoppingSyncQueue, orderId]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadShoppingList(orderId), flushShoppingSyncQueue()]);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    Animated.timing(pantryOpacity, {
      toValue: pantryOpen ? 1 : 0,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [pantryOpen, pantryOpacity]);

  useEffect(
    () => () => {
      if (undoTimer.current) {
        clearTimeout(undoTimer.current);
      }
    },
    [],
  );

  // v1.5 需求 #1：常备调料默认家里已有，绝不计入待买/剩余未买计数，也不阻塞开火
  const buyItems = useMemo(
    () => (list ? list.groups.flatMap((group) => group.items) : []),
    [list],
  );
  const boughtCount = buyItems.filter((item) => item.isBought).length;
  const remainingCount = buyItems.length - boughtCount;
  const allBought = buyItems.length === 0 || boughtCount === buyItems.length;

  /** 按微信易读格式生成纯文本清单，方便直接复制或分享给家人顺路采购 */
  const shareText = useMemo(() => {
    if (!list) {
      return '';
    }
    const header = order
      ? `${familyName} · ${mealSlotLabel(order.mealDate, order.mealType)}买菜清单`
      : `${familyName} 买菜清单`;
    const metaParts: string[] = [];
    if (order?.dinersCount) metaParts.push(`${order.dinersCount}人`);
    if (order?.expectedServeTime) metaParts.push(`${order.expectedServeTime}开饭`);
    if ((order?.tasteTags ?? []).length > 0) metaParts.push(order!.tasteTags.join(' '));

    const lines: string[] = [header];
    if (metaParts.length > 0) {
      lines.push(metaParts.join(' · '));
    }

    let itemTotal = 0;
    for (const group of list.groups) {
      const picked = group.items.filter((item) => includeBought || !item.isBought);
      if (picked.length === 0) {
        continue;
      }
      lines.push('');
      lines.push(`【${INGREDIENT_CATEGORY_LABELS[group.category]}】`);
      for (const item of picked) {
        const sources = Array.from(new Set(item.sources.map((source) => source.dishName)));
        const mark = item.isBought ? '[已买]' : '[待买]';
        const name = item.displayName ?? item.nameNormalized;
        const srcText = sources.length > 0 ? `（${sources.join('、')}）` : '';
        lines.push(`${mark} ${name} ${item.displayText}${srcText}`);
        itemTotal += 1;
      }
    }

    if (includePantry) {
      const pantryPicked = list.pantryItems.filter((item) => includeBought || !item.isBought);
      if (pantryPicked.length > 0) {
        lines.push('');
        lines.push('【常备调料】');
        for (const item of pantryPicked) {
          const mark = item.isBought ? '[已买]' : '[待买]';
          lines.push(`${mark} ${item.displayName ?? item.nameNormalized} ${item.displayText}`);
          itemTotal += 1;
        }
      }
    }

    if (itemTotal === 0) {
      lines.push('');
      lines.push('当前勾选条件下的食材已经全部买齐啦');
    } else {
      lines.push('');
      // 微信里「待买」比「共 N 项」更像一句人话，收尾时对方不需要再问一句
      lines.push(includeBought ? `合计 ${itemTotal} 项（含已买）` : `合计 ${itemTotal} 项待买`);
      if (includePantry) {
        lines.push('（常备调料是家里常规备货，顺手看看缺不缺）');
      }
    }
    return lines.join('\n');
  }, [familyName, includeBought, includePantry, list, order]);

  async function handleShare() {
    if (!shareText) {
      return;
    }
    if (Platform.OS === 'web') {
      try {
        const clip = (
          globalThis as {
            navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } };
          }
        ).navigator?.clipboard;
        if (clip?.writeText) {
          await clip.writeText(shareText);
          showToast('清单已复制，直接粘贴发给家人吧', 'success');
        } else {
          showToast('请长按或全选下方清单文本复制', 'info');
        }
      } catch {
        showToast('请长按或全选下方清单文本复制', 'info');
      }
      return;
    }
    try {
      await Share.share({ message: shareText, title: '买菜清单' });
    } catch {
      showToast('没能调起系统分享，可以长按下方文本复制', 'warn');
    }
  }

  function handleToggle(item: ShoppingListItem) {
    toggleShoppingItem(orderId, item.id);
    setUndo({ itemId: item.id, name: item.displayName ?? item.nameNormalized, restoreTo: item.isBought });
    if (undoTimer.current) {
      clearTimeout(undoTimer.current);
    }
    undoTimer.current = setTimeout(() => setUndo(null), UNDO_WINDOW_MS);
  }

  function handleUndo() {
    if (!undo) {
      return;
    }
    toggleShoppingItem(orderId, undo.itemId);
    setUndo(null);
    if (undoTimer.current) {
      clearTimeout(undoTimer.current);
      undoTimer.current = null;
    }
  }

  // ---------------------------------------------------------------- v2.4 顺路带菜

  const errandItems = useMemo(
    () => buyItems.filter((item) => errandIds.includes(item.id)),
    [buyItems, errandIds],
  );

  /** 勾选若干未买食材 → `回家顺路带一下：大葱 1 根、嫩豆腐 1 盒`（shared 单源纯函数） */
  const errandText = useMemo(
    () =>
      formatErrandCarryText(
        errandItems.map((item) => ({
          name: item.displayName ?? item.nameNormalized,
          displayText: item.displayText,
        })),
      ),
    [errandItems],
  );

  const toggleErrand = (itemId: string) => {
    setErrandIds((current) =>
      current.includes(itemId)
        ? current.filter((id) => id !== itemId)
        : [...current, itemId],
    );
  };

  const exitErrand = () => {
    setErrandMode(false);
    setErrandIds([]);
  };

  /**
   * P2-5：按钮文案必须与真实动作一致——web 是写剪贴板（复制），
   * 原生端走系统分享面板（分享）。以前两边都写「复制」，原生用户点下去弹出分享面板会很困惑。
   */
  const errandActionLabel = Platform.OS === 'web' ? '复制顺路带菜' : '分享顺路带菜';

  async function copyErrand() {
    if (!errandText) {
      return;
    }
    if (Platform.OS === 'web') {
      try {
        const clip = (
          globalThis as {
            navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } };
          }
        ).navigator?.clipboard;
        if (clip?.writeText) {
          await clip.writeText(errandText);
          showToast('顺路带菜的文案已复制，粘贴发家人就行', 'success');
          exitErrand();
          return;
        }
      } catch {
        // 落到下面的兜底提示
      }
      showToast('当前环境不支持一键复制，可长按下方预览文本复制', 'info');
      return;
    }
    try {
      // 原生端没有剪贴板依赖（不改 package.json 的硬约束）：
      // 走系统分享面板，粘到微信里就是同一段文案，一只手也能完成
      await Share.share({ message: errandText, title: '顺路带菜' });
      exitErrand();
    } catch {
      showToast('没能调起系统分享，可以手动复制预览文本', 'warn');
    }
  }

  async function submitManual() {
    const name = manualName.trim();
    if (name.length === 0) {
      showToast('写个名字吧，比如「一提抽纸」', 'warn');
      return;
    }
    setSaving(true);
    const result = await addManualShoppingItem(
      orderId,
      name,
      manualAmount.trim().length > 0 ? manualAmount.trim() : '适量',
      manualCategory,
    );
    setSaving(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    setManualName('');
    setManualAmount('');
    setManualCategory('AUXILIARY');
    setManualOpen(false);
  }

  if (!list) {
    return (
      <StackScaffold title="买菜清单">
        <EmptyState
          illustration="empty-shopping"
          title="清单还没生成"
          description="先在厨房把这一餐「开火」，系统会按已确认的菜品自动合并配料。"
          actionLabel="回厨房看板"
          onAction={() => router.replace('/(tabs)/kitchen')}
        />
      </StackScaffold>
    );
  }

  return (
    <StackScaffold
      title="买菜清单"
      subtitle={
        order
          ? `${mealSlotLabel(order.mealDate, order.mealType)} · 待买 ${buyItems.length} 项 · 已买 ${boughtCount}${
              list.pantryItems.length > 0 ? ` · 常备 ${list.pantryItems.length}` : ''
            }`
          : `待买 ${buyItems.length} 项 · 已买 ${boughtCount}${
              list.pantryItems.length > 0 ? ` · 常备 ${list.pantryItems.length}` : ''
            }`
      }
      refreshing={refreshing}
      onRefresh={() => {
        void handleRefresh();
      }}
      headerRight={
        <View style={styles.headerRight}>
          {/*
            v2.4：队列非空才显示「待同步 N」；为 0 时一个像素都不占。
            点一下手动重试——菜市场里用户最需要的是「再试一次」这个动作。
          */}
          {syncPending > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`还有 ${syncPending} 项待同步，点一下重试`}
              onPress={() => {
                void flushShoppingSyncQueue();
              }}
              style={styles.syncBadge}
            >
              <Text style={styles.syncBadgeText}>待同步 {syncPending}</Text>
            </Pressable>
          ) : null}
          {buyItems.length > 0 && !allBought ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => markAllShoppingBought(orderId)}
              style={styles.markAllBtn}
            >
              <Text style={styles.markAll}>全部已买</Text>
            </Pressable>
          ) : null}
        </View>
      }
      footer={
        errandMode ? (
          <>
            <Text style={[typography.caption, styles.errandPreview]} numberOfLines={2}>
              {errandText || '先勾几样要顺路带的食材'}
            </Text>
            <Button
              label={
                errandItems.length > 0
                  ? `${errandActionLabel}（${errandItems.length} 项）`
                  : '还没选食材'
              }
              leftIcon={
                errandItems.length > 0 ? (
                  Platform.OS === 'web' ? (
                    <Clipboard size={17} strokeWidth={1.75} color={colors.onCinnabar} />
                  ) : (
                    <Share2 size={17} strokeWidth={1.75} color={colors.onCinnabar} />
                  )
                ) : undefined
              }
              size="lg"
              fullWidth
              disabled={errandItems.length === 0}
              onPress={() => {
                void copyErrand();
              }}
            />
            <Button label="退出多选" variant="ghost" size="sm" onPress={exitErrand} />
          </>
        ) : (
          <>
            {/*
              T-042 提效：主按钮永远可点。菜市场里经常有几项买不到、或家里本来就有，
              卡在「还剩 N 项没买」永远进不了厨房是最廉价的阻塞。
              剩下几项直接写在按钮上，要一次性勾完右上角还有「全部已买」。
            */}
            <Button
              label={
                allBought ? '进入厨房开始做菜' : `直接去厨房做菜（未勾 ${remainingCount} 项）`
              }
              leftIcon={<Flame size={17} strokeWidth={1.75} color={colors.onCinnabar} />}
              size="lg"
              fullWidth
              onPress={() => router.replace({ pathname: '/kitchen/cook/[orderId]', params: { orderId } })}
            />
            {/* v1.5 需求 #2 + #3：全页只保留唯一「发给家人买」入口，次级动作收进「更多」保证按钮文字完整 */}
            <View style={styles.footerRow}>
              <Button
                label="发给家人买"
                leftIcon={<Share2 size={16} strokeWidth={1.75} color={colors.ink} />}
                variant="secondary"
                size="md"
                onPress={() => setShareOpen(true)}
                style={styles.footerButton}
              />
              <Button
                label="更多"
                leftIcon={<MoreHorizontal size={16} strokeWidth={1.75} color={colors.ink} />}
                variant="secondary"
                size="md"
                onPress={() => setMoreOpen(true)}
                style={styles.footerButton}
              />
            </View>
          </>
        )
      }
    >
      {buyItems.length === 0 && list.pantryItems.length === 0 ? (
        <EmptyState
          illustration="empty-shopping"
          title="这一餐没有需要买的料"
          description="配料都齐全，直接进厨房开火吧。"
          actionLabel="进入厨房开始做菜"
          onAction={() => router.replace({ pathname: '/kitchen/cook/[orderId]', params: { orderId } })}
        />
      ) : (
        <>
          {order ? (
            <DiningMetaBar
              dinersCount={order.dinersCount}
              expectedServeTime={order.expectedServeTime}
              tasteTags={order.tasteTags}
              compact
            />
          ) : null}

          {buyItems.length === 0 ? (
            <Card tone="moss" padding={space.md} style={styles.groupCard}>
              <View style={styles.groupTitleRow}>
                <Check size={16} strokeWidth={2} color={colors.moss} />
                <Text style={styles.groupTitle}>今日无需额外采购</Text>
              </View>
              <Text style={[typography.caption, styles.pantryHint]}>
                所需配料都在下方「家里已有常备调料」里；如果某样缺了，展开点「缺了，必买」即可移回采购单。
              </Text>
            </Card>
          ) : null}

          {/* v2.4 顺路带菜入口：未买食材区上方一颗低调方角按钮，不抢「全部已买」的位置 */}
          {buyItems.length > 0 ? (
            <View style={styles.errandRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: errandMode }}
                accessibilityLabel={errandMode ? '退出顺路带菜多选' : '开始顺路带菜多选'}
                onPress={() => {
                  if (errandMode) {
                    exitErrand();
                    return;
                  }
                  setErrandMode(true);
                  setErrandIds([]);
                }}
                style={[styles.errandChip, errandMode ? styles.errandChipActive : null]}
              >
                {errandMode ? (
                  <Check size={15} strokeWidth={2} color={colors.cinnabar} />
                ) : (
                  <ShoppingBag size={15} strokeWidth={1.75} color={colors.inkSoft} />
                )}
                <Text
                  style={[
                    styles.errandChipText,
                    errandMode ? styles.errandChipTextActive : null,
                  ]}
                >
                  {errandMode ? `顺路带菜 · 已选 ${errandIds.length}` : '顺路带菜'}
                </Text>
              </Pressable>
              {errandMode ? (
                <Text style={[typography.caption, styles.errandHint]}>
                  勾几样让家人顺路带回来
                </Text>
              ) : null}
            </View>
          ) : null}

          {list.groups.map((group) => (
            <Card key={group.category} padding={space.md} style={styles.groupCard}>
              <View style={styles.groupHeader}>
                <View style={styles.groupTitleRow}>
                  {renderCategoryIcon(group.category, colors.inkSoft)}
                  <Text style={styles.groupTitle}>
                    {INGREDIENT_CATEGORY_LABELS[group.category]}
                  </Text>
                </View>
                <Text style={[typography.caption, styles.groupCount]}>
                  {group.items.filter((item) => item.isBought).length}/{group.items.length}
                </Text>
              </View>

              {group.items.map((item, idx) => (
                <ShoppingRow
                  key={item.id}
                  item={item}
                  isLast={idx === group.items.length - 1}
                  // 顺路带菜只对「还没买」的条目有意义：已买的不需要再让别人带
                  selectMode={errandMode && !item.isBought}
                  selected={errandIds.includes(item.id)}
                  onSelect={() => toggleErrand(item.id)}
                  onToggle={() => handleToggle(item)}
                  pantryActionLabel="家里有"
                  onTogglePantry={() => toggleShoppingItemPantry(orderId, item.id)}
                />
              ))}
            </Card>
          ))}

          {list.pantryItems.length > 0 ? (
            <Card padding={space.md} style={styles.groupCard}>
              <Pressable
                onPress={() => setPantryOpen((open) => !open)}
                accessibilityRole="button"
                accessibilityState={{ expanded: pantryOpen }}
                style={styles.pantryHeader}
              >
                <View style={styles.groupTitleRow}>
                  <Droplets size={15} strokeWidth={1.75} color={colors.inkSoft} />
                  <Text style={styles.groupTitle}>
                    家里已有常备调料（{list.pantryItems.length}）
                  </Text>
                </View>
                {pantryOpen ? (
                  <ChevronUp size={18} strokeWidth={1.75} color={colors.inkMuted} />
                ) : (
                  <ChevronDown size={18} strokeWidth={1.75} color={colors.inkMuted} />
                )}
              </Pressable>
              <Text style={[typography.caption, styles.pantryHint]}>
                默认不计入待买；某样家里缺了点「缺了，必买」立刻挪回上方清单。
              </Text>
              {pantryOpen ? (
                <Animated.View style={{ opacity: pantryOpacity }}>
                  {list.pantryItems.map((item, idx) => (
                    <ShoppingRow
                      key={item.id}
                      item={item}
                      isLast={idx === list.pantryItems.length - 1}
                      onToggle={() => handleToggle(item)}
                      pantryActionLabel="缺了，必买"
                      onTogglePantry={() => toggleShoppingItemPantry(orderId, item.id)}
                    />
                  ))}
                </Animated.View>
              ) : null}
            </Card>
          ) : null}
        </>
      )}

      {/* 撤销条：勾错了不用去列表里翻回来 */}
      {undo ? (
        <View style={styles.undoBar}>
          <Text style={styles.undoText} numberOfLines={1}>
            「{undo.name}」已标记为{undo.restoreTo ? '未买' : '已买'}
          </Text>
          <Pressable onPress={handleUndo} style={styles.undoActionBtn}>
            <Text style={styles.undoAction}>撤销</Text>
          </Pressable>
        </View>
      ) : null}

      <BottomSheet
        visible={manualOpen}
        onClose={() => setManualOpen(false)}
        title="手动增补"
        subtitle="顺手要买的东西，比如一提抽纸、半斤虾"
        footer={
          <>
            <Button
              label="加进清单"
              size="lg"
              fullWidth
              loading={saving}
              onPress={() => {
                void submitManual();
              }}
            />
            <Button label="先不加" variant="ghost" size="sm" onPress={() => setManualOpen(false)} />
          </>
        }
      >
        <Text style={[typography.caption, styles.fieldLabel]}>名称</Text>
        <TextInput
          value={manualName}
          onChangeText={setManualName}
          placeholder="比如：一提抽纸"
          placeholderTextColor={colors.inkMuted}
          maxLength={50}
          style={styles.input}
        />
        <Text style={[typography.caption, styles.fieldLabel]}>数量</Text>
        <TextInput
          value={manualAmount}
          onChangeText={setManualAmount}
          placeholder="比如：半斤 / 1 包（可留空）"
          placeholderTextColor={colors.inkMuted}
          maxLength={20}
          style={styles.input}
        />
        <Text style={[typography.caption, styles.fieldLabel]}>归到哪一栏</Text>
        <View style={styles.chipRow}>
          {(['MAIN', 'AUXILIARY', 'SEASONING'] as IngredientCategory[]).map((category) => {
            const active = manualCategory === category;
            return (
              <Pressable
                key={category}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setManualCategory(category)}
                style={[styles.chip, active ? styles.chipActive : null]}
              >
                {renderCategoryIcon(category, active ? colors.onCinnabar : colors.inkSoft)}
                <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                  {INGREDIENT_CATEGORY_LABELS[category]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </BottomSheet>

      <BottomSheet
        visible={shareOpen}
        onClose={() => setShareOpen(false)}
        title="发给家人买菜"
        subtitle="已自动排版好主料、辅料与对应菜品，可直接复制或发微信"
        footer={
          <>
            <Button
              label={Platform.OS === 'web' ? '一键复制清单' : '分享给微信 / 家人'}
              leftIcon={
                Platform.OS === 'web' ? (
                  <Clipboard size={17} strokeWidth={1.75} color={colors.onCinnabar} />
                ) : (
                  <Share2 size={17} strokeWidth={1.75} color={colors.onCinnabar} />
                )
              }
              size="lg"
              fullWidth
              onPress={() => {
                void handleShare();
              }}
            />
            <Button label="关掉" variant="ghost" size="sm" onPress={() => setShareOpen(false)} />
          </>
        }
      >
        <View style={styles.chipRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: includeBought }}
            onPress={() => setIncludeBought((value) => !value)}
            style={[styles.chip, includeBought ? styles.chipActive : null]}
          >
            {includeBought ? (
              <Check size={14} strokeWidth={2} color={colors.onCinnabar} />
            ) : null}
            <Text style={[styles.chipText, includeBought ? styles.chipTextActive : null]}>
              包含已买项
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: includePantry }}
            onPress={() => setIncludePantry((value) => !value)}
            style={[styles.chip, includePantry ? styles.chipActive : null]}
          >
            {includePantry ? (
              <Check size={14} strokeWidth={2} color={colors.onCinnabar} />
            ) : null}
            <Text style={[styles.chipText, includePantry ? styles.chipTextActive : null]}>
              包含常备调料
            </Text>
          </Pressable>
        </View>
        <View style={styles.shareBox}>
          <Text selectable style={styles.sharePreview}>
            {shareText}
          </Text>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={moreOpen}
        onClose={() => setMoreOpen(false)}
        title="更多操作"
        footer={
          <Button label="收起" variant="ghost" size="sm" onPress={() => setMoreOpen(false)} />
        }
      >
        <Button
          label="手动增补食材"
          leftIcon={<Plus size={16} strokeWidth={1.75} color={colors.ink} />}
          variant="secondary"
          size="md"
          fullWidth
          onPress={() => {
            setMoreOpen(false);
            setManualOpen(true);
          }}
        />
        <Button
          label="直接进厨房做菜"
          leftIcon={<Flame size={16} strokeWidth={1.75} color={colors.ink} />}
          variant="secondary"
          size="md"
          fullWidth
          onPress={() => {
            setMoreOpen(false);
            router.replace({ pathname: '/kitchen/cook/[orderId]', params: { orderId } });
          }}
        />
      </BottomSheet>
    </StackScaffold>
  );
}

function ShoppingRow({
  item,
  isLast = false,
  onToggle,
  pantryActionLabel,
  onTogglePantry,
  selectMode = false,
  selected = false,
  onSelect,
}: {
  item: ShoppingListItem;
  isLast?: boolean;
  onToggle: () => void;
  pantryActionLabel?: string;
  onTogglePantry?: () => void;
  /** v2.4 顺路带菜多选模式：整行变成「选中要让家人带的东西」，不触发买/不买 */
  selectMode?: boolean;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const sources = Array.from(new Set(item.sources.map((source) => source.dishName)));
  const checked = selectMode ? selected : item.isBought;
  return (
    <View style={[styles.row, isLast ? styles.rowLast : null]}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel={
          selectMode
            ? `${item.displayName ?? item.nameNormalized} ${item.displayText}，${selected ? '已选入顺路带菜' : '未选入顺路带菜'}`
            : `${item.displayName ?? item.nameNormalized} ${item.displayText}`
        }
        onPress={selectMode ? onSelect : onToggle}
        style={({ pressed }) => [styles.rowTapArea, pressed ? styles.rowPressed : null]}
      >
        <View
          style={[
            styles.checkbox,
            selectMode
              ? selected
                ? styles.checkboxSelected
                : null
              : item.isBought
                ? styles.checkboxDone
                : null,
          ]}
        >
          {checked ? <Check size={15} strokeWidth={2.2} color={colors.onCinnabar} /> : null}
        </View>
        <View style={styles.rowMain}>
          <View style={styles.rowTitleLine}>
            <Text style={[styles.rowName, item.isBought ? styles.rowDone : null]}>
              {item.displayName ?? item.nameNormalized}
            </Text>
            {item.isManual ? <TagBadge label="手动" tone="muted" /> : null}
          </View>
          {sources.length > 0 ? (
            <Text style={styles.rowSources} numberOfLines={1}>
              来源：{sources.join('、')}
            </Text>
          ) : null}
        </View>
        <Text style={[styles.rowAmount, item.isBought ? styles.rowDone : null]}>
          {item.displayText}
        </Text>
      </Pressable>
      {!selectMode && pantryActionLabel && onTogglePantry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${item.displayName ?? item.nameNormalized} ${pantryActionLabel}`}
          onPress={onTogglePantry}
          style={({ pressed }) => [styles.pantryActionBtn, pressed ? styles.rowPressed : null]}
        >
          <Text style={styles.pantryActionText}>{pantryActionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  // v2.4 待同步徽标：极简小字，队列为空时完全不渲染
  syncBadge: {
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    backgroundColor: colors.amberWash,
    borderWidth: hairline,
    borderColor: colors.amberLine,
    // P2-7：真实的 44pt 热区，不靠 hitSlop——headerRight 有固定高度，hitSlop 会被裁掉
    minHeight: touch.min,
    justifyContent: 'center',
  },
  syncBadgeText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.amber,
  },
  markAllBtn: {
    minHeight: touch.min,
    paddingHorizontal: space.xs,
    justifyContent: 'center',
  },
  markAll: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.moss,
  },
  errandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
  },
  // v2.4 顺路带菜开关：44pt 真实热区，端方圆角
  errandChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touch.min,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.bgCard,
    justifyContent: 'center',
  },
  errandChipActive: {
    backgroundColor: colors.cinnabarWash,
    borderColor: colors.cinnabarLine,
  },
  errandChipText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  errandChipTextActive: {
    color: colors.cinnabar,
  },
  errandHint: {
    color: colors.inkMuted,
    flexShrink: 1,
  },
  errandPreview: {
    color: colors.inkSoft,
  },
  groupCard: {
    gap: space.xxs,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
    paddingBottom: space.xs,
  },
  groupTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  groupTitle: {
    fontFamily: fonts.brand,
    fontSize: 16,
    lineHeight: 23,
    fontWeight: '700',
    color: colors.ink,
  },
  groupCount: {
    fontFamily: fonts.num,
    color: colors.inkMuted,
    fontVariant: ['tabular-nums'],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 52,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  rowLast: {
    borderBottomWidth: 0,
  },
  rowTapArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch.min,
    paddingVertical: 6,
  },
  pantryActionBtn: {
    minHeight: touch.min,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pantryActionText: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.inkSoft,
  },
  shareBox: {
    backgroundColor: colors.bgSunken,
    borderRadius: radius.sm,
    padding: space.sm,
  },
  sharePreview: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 20,
    color: colors.ink,
  },
  rowPressed: {
    backgroundColor: colors.bgSunken,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: radius.xs + 2,
    borderWidth: 1.5,
    borderColor: colors.inkMuted,
    backgroundColor: colors.bgCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxDone: {
    backgroundColor: colors.moss,
    borderColor: colors.moss,
  },
  checkboxSelected: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  rowMain: {
    flex: 1,
    gap: 1,
  },
  rowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowName: {
    fontFamily: fonts.body,
    fontSize: 16,
    fontWeight: '600',
    color: colors.ink,
  },
  rowSources: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 15,
    color: colors.inkMuted,
  },
  rowAmount: {
    fontFamily: fonts.num,
    fontSize: 15,
    color: colors.inkSoft,
    maxWidth: 120,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  rowDone: {
    textDecorationLine: 'line-through',
    color: colors.inkMuted,
  },
  pantryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: touch.min,
  },
  pantryHint: {
    color: colors.inkMuted,
    marginBottom: 2,
  },
  undoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    backgroundColor: colors.ink,
    borderRadius: radius.control,
    paddingLeft: space.md,
    paddingRight: space.xs,
    minHeight: 48,
  },
  undoText: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.bgCard,
  },
  undoActionBtn: {
    minHeight: touch.min,
    paddingHorizontal: space.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  undoAction: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '700',
    color: colors.amberWash,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  footerButton: {
    flex: 1,
  },
  fieldLabel: {
    color: colors.inkSoft,
  },
  input: {
    fontFamily: fonts.body,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: 48,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    minHeight: touch.min,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  chipText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.inkSoft,
  },
  chipTextActive: {
    color: colors.onCinnabar,
    fontWeight: '600',
  },
});
