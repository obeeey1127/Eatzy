/**
 * P31 菜品新建 / 编辑（大厨建菜的主战场，`?id=<dishId>` 有值即编辑）。
 *
 * 三块交互难点都在这里落地：
 *  - 封面图：拍照 / 相册 → expo-image-manipulator 压到长边 ≤1600、JPEG 0.7 → 预览；
 *    Mock 模式保留本地 URI，真实模式走 D7 上传换 coverUrl；
 *  - 结构化配料行（P31-1）：逐行增删，单位快捷选 + 自定义，「适量/少许」自动隐藏数量框，
 *    分类三选一，常备调料单独勾选；
 *  - 教学外链（P31-2）：平台 + 标题 + URL，URL 做一次格式校验，允许多条。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Alert,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CheckSquare, Plus, Square, X } from 'lucide-react-native';
import {
  DISH_CATEGORIES,
  DISH_CATEGORY_LABELS,
  EXTERNAL_LINK_PLATFORMS,
  EXTERNAL_LINK_PLATFORM_LABELS,
  INGREDIENT_CATEGORY_LABELS,
  normalizeDishMealTypes,
  type DishCategory,
  type DishStatus,
  type ExternalLinkPlatform,
  type IngredientCategory,
  type MealType,
} from '@eatzy/shared';

import { Button, Card, EmptyState, StackScaffold, TagBadge } from '../../src/components';
import { isMockMode } from '../../src/services/api-client';
import { pickCompressedImage } from '../../src/services/image-picker';
import { uploadDishImageRemote } from '../../src/services/remote';
import { selectDishDetail, useAppStore } from '../../src/store/useAppStore';
import { colors, fonts, hairline, radius, space, touch, typography } from '../../src/theme/tokens';

const UNIT_PRESETS = ['g', '斤', '个', '勺', 'ml', '适量', '少许'];
const FUZZY_UNITS = ['适量', '少许'];
const MAX_EDGE = 1600;

/**
 * v2.2 适用餐次：只给 3 选 1 芯片。
 * 家庭场景不需要「星期几吃早餐」这种粒度，“早餐 / 午晚餐 / 通用”已能表达全部真实意图，
 * 少一个选项就少一次犹豫。
 */
const MEAL_TYPE_OPTIONS: { key: string; label: string; mealTypes: MealType[] }[] = [
  { key: 'LUNCH_DINNER', label: '午/晚餐', mealTypes: ['LUNCH', 'DINNER'] },
  { key: 'BREAKFAST', label: '早餐', mealTypes: ['BREAKFAST'] },
  { key: 'ALL', label: '早午晚通用', mealTypes: ['BREAKFAST', 'LUNCH', 'DINNER'] },
];

/**
 * 历史菜的餐次 → 当前选中哪颗选项（T-046 P2-5 精确匹配）：
 *  - 仅 ['BREAKFAST'] → 早餐；
 *  - 仅含午/晚餐（不含早餐）→ 午/晚餐；
 *  - 同时含早餐与任一正餐（包括早+午 / 早+晚 / 三餐）→ 早午晚通用（不再把混合菜高亮成纯早餐）。
 */
function mealTypesToOption(mealTypes: readonly MealType[] | null | undefined): string {
  const normalized = normalizeDishMealTypes(mealTypes);
  const hasBreakfast = normalized.includes('BREAKFAST');
  const hasMainMeal = normalized.includes('LUNCH') || normalized.includes('DINNER');
  if (hasBreakfast && hasMainMeal) {
    return 'ALL';
  }
  return hasBreakfast ? 'BREAKFAST' : 'LUNCH_DINNER';
}

interface IngredientRow {
  key: string;
  displayName: string;
  amount: string;
  unit: string;
  category: IngredientCategory;
  isPantryStaple: boolean;
}

interface LinkRow {
  key: string;
  platform: ExternalLinkPlatform;
  title: string;
  url: string;
}

let rowSeq = 0;
function nextKey(prefix: string): string {
  rowSeq += 1;
  return `${prefix}-${rowSeq}`;
}

function emptyIngredient(): IngredientRow {
  return {
    key: nextKey('ing'),
    displayName: '',
    amount: '',
    unit: 'g',
    category: 'MAIN',
    isPantryStaple: false,
  };
}

function isFuzzyUnit(unit: string): boolean {
  return FUZZY_UNITS.includes(unit.trim());
}

function isValidUrl(url: string): boolean {
  return /^https?:\/\/[^\s]+\.[^\s]+/i.test(url.trim());
}

export default function DishEditScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    id?: string;
    prefillName?: string;
    prefillMealType?: string;
  }>();
  const dishId = params.id ?? '';
  const isEditing = dishId.length > 0;
  // v1.2：大厨从「家人心愿菜」点「收入菜库」进来时，菜名已经带在路由上
  const prefillName = typeof params.prefillName === 'string' ? params.prefillName.trim() : '';
  // v2.2：从厨房「早餐」餐次点「新建一道」时，适用餐次直接顶选早餐，少点一次
  const prefillMealType = params.prefillMealType === 'BREAKFAST' ? 'BREAKFAST' : null;

  const detail = useAppStore((state) => selectDishDetail(state, dishId));
  const dishDetails = useAppStore((state) => state.dishDetails);
  const activeFamilyId = useAppStore((state) => state.activeFamilyId);
  const userId = useAppStore((state) => state.user?.id ?? null);
  const loadDishDetail = useAppStore((state) => state.loadDishDetail);
  const createDish = useAppStore((state) => state.createDish);
  const updateDish = useAppStore((state) => state.updateDish);
  const deleteDish = useAppStore((state) => state.deleteDish);
  const showToast = useAppStore((state) => state.showToast);

  const [hydrated, setHydrated] = useState(!isEditing);
  // 新建菜品且带 prefillName 时直接预填，省掉大厨再手打一遍心愿菜的名字
  const [name, setName] = useState(isEditing ? '' : prefillName);
  const [category, setCategory] = useState<DishCategory>('MEAT');
  /**
   * v2.2：存的是**完整数组**而不是选项 key。
   * 这样历史存量菜如果是 ['LUNCH'] 这种不在选项上的组合，不改选项直接保存也不会被静默改成午/晚餐。
   */
  const [mealTypes, setMealTypes] = useState<MealType[]>(
    prefillMealType === 'BREAKFAST' ? ['BREAKFAST'] : ['LUNCH', 'DINNER'],
  );
  const [prepTime, setPrepTime] = useState('');
  const [notes, setNotes] = useState('');
  const [coverUri, setCoverUri] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [ingredients, setIngredients] = useState<IngredientRow[]>([emptyIngredient()]);
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [saving, setSaving] = useState(false);

  const hydratedRef = useRef(false);

  useEffect(() => {
    if (!isEditing) {
      return;
    }
    void loadDishDetail(dishId);
  }, [dishId, isEditing, loadDishDetail]);

  // 编辑模式：详情回来后灌一次表单，之后不再覆盖用户正在改的内容
  useEffect(() => {
    if (!isEditing || !detail || hydratedRef.current) {
      return;
    }
    hydratedRef.current = true;
    setName(detail.name);
    setCategory(detail.category);
    setMealTypes(normalizeDishMealTypes(detail.mealTypes));
    setPrepTime(detail.prepTimeMinutes ? String(detail.prepTimeMinutes) : '');
    setNotes(detail.myNotes ?? '');
    setCoverUri(detail.coverUrl);
    setCoverUrl(detail.coverUrl);
    setIngredients(
      detail.ingredients.length > 0
        ? detail.ingredients.map((ingredient) => ({
            key: nextKey('ing'),
            displayName: ingredient.displayName,
            amount: ingredient.amount === null ? '' : String(ingredient.amount),
            unit: ingredient.unit ?? '适量',
            category: ingredient.category,
            isPantryStaple: ingredient.isPantryStaple,
          }))
        : [emptyIngredient()],
    );
    setLinks(
      detail.externalLinks.map((link) => ({
        key: nextKey('link'),
        platform: link.platform,
        title: link.title,
        url: link.url,
      })),
    );
    setHydrated(true);
  }, [detail, isEditing]);

  /** 历史食材联想：家里做过的配料比任何内置词库都准 */
  const ingredientSuggestions = useMemo(() => {
    const seen = new Map<string, { unit: string; category: IngredientCategory }>();
    for (const dish of dishDetails) {
      for (const ingredient of dish.ingredients) {
        if (!seen.has(ingredient.displayName)) {
          seen.set(ingredient.displayName, {
            unit: ingredient.unit ?? '适量',
            category: ingredient.category,
          });
        }
      }
    }
    return Array.from(seen.entries()).slice(0, 14);
  }, [dishDetails]);

  const patchIngredient = (key: string, patch: Partial<IngredientRow>) => {
    setIngredients((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const patchLink = (key: string, patch: Partial<LinkRow>) => {
    setLinks((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const pickImage = async (target: 'camera' | 'library') => {
    const result = await pickCompressedImage(target, { maxEdge: MAX_EDGE, compress: 0.7 });
    if (result.status === 'cancelled') {
      return;
    }
    if (result.status === 'denied') {
      showToast(
        result.target === 'camera'
          ? '相机权限没给，可以在手机设置里打开，或直接从相册选'
          : '相册权限没给，可以在手机设置里打开',
        'warn',
      );
      return;
    }
    if (result.status === 'failed') {
      showToast('图片处理没成功，换一张试试', 'warn');
      return;
    }

    setCoverUri(result.uri);

    if (isMockMode() || !activeFamilyId) {
      // Mock：本地 URI 直接当封面，不假装上传过
      setCoverUrl(result.uri);
      showToast('封面选好了（Mock 模式只存在本机）', 'info');
      return;
    }

    setUploading(true);
    try {
      const uploaded = await uploadDishImageRemote(activeFamilyId, {
        uri: result.uri,
        mimeType: result.mimeType,
        fileName: `dish-${Date.now()}.jpg`,
      });
      setCoverUrl(uploaded.coverUrl);
      showToast('封面传上去了', 'success');
    } catch {
      showToast('封面没传上去，可以先保存，稍后再补', 'warn');
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    if (name.trim().length === 0) {
      showToast('先给这道菜起个名字', 'warn');
      return;
    }
    const filledIngredients = ingredients.filter((row) => row.displayName.trim().length > 0);
    const validLinks = links.filter(
      (row) => row.title.trim().length > 0 && isValidUrl(row.url),
    );
    const invalidLink = links.some(
      (row) => row.url.trim().length > 0 && !isValidUrl(row.url),
    );
    if (invalidLink) {
      showToast('教学链接要以 http:// 或 https:// 开头', 'warn');
      return;
    }

    const prepTimeMinutes = prepTime.trim().length > 0 ? Number(prepTime.trim()) : null;
    if (prepTimeMinutes !== null && (!Number.isFinite(prepTimeMinutes) || prepTimeMinutes <= 0)) {
      showToast('预计耗时填个分钟数，比如 30', 'warn');
      return;
    }

    const input = {
      name: name.trim(),
      coverUrl,
      category,
      // v2.2 适用餐次：直接透传当前选项选中的那一组（历史单餐次组合不改就保留原值）
      mealTypes,
      // v1.5 需求 #13：菜库只保存正式菜品，不再在菜库维护「心愿单」状态
      status: 'CAN_COOK' as DishStatus,
      prepTimeMinutes: prepTimeMinutes === null ? null : Math.min(600, Math.round(prepTimeMinutes)),
      myNotes: notes.trim().length > 0 ? notes.trim() : null,
      externalLinks: validLinks.map((row) => ({
        platform: row.platform,
        title: row.title.trim(),
        url: row.url.trim(),
      })),
      ingredients: filledIngredients.map((row, index) => ({
        displayName: row.displayName.trim(),
        amount: isFuzzyUnit(row.unit)
          ? null
          : row.amount.trim().length > 0 && Number.isFinite(Number(row.amount.trim()))
            ? Number(row.amount.trim())
            : null,
        unit: row.unit.trim().length > 0 ? row.unit.trim() : null,
        category: row.category,
        isPantryStaple: row.isPantryStaple,
        sortOrder: index,
      })),
    };

    setSaving(true);
    const result = isEditing ? await updateDish(dishId, input) : await createDish(input);
    setSaving(false);
    if (!result.ok) {
      showToast(result.message, 'warn');
      return;
    }
    router.replace('/(tabs)/dishes');
  };

  const confirmDelete = () => {
    Alert.alert(
      `删除「${detail?.name ?? '这道菜'}」？`,
      '删掉后家人就点不到它了，但历史订单里已经点过的记录还会保留。',
      [
        { text: '不删', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: async () => {
            const result = await deleteDish(dishId);
            if (!result.ok) {
              showToast(result.message, 'warn');
              return;
            }
            router.replace('/(tabs)/dishes');
          },
        },
      ],
    );
  };

  if (isEditing && !hydrated) {
    return (
      <StackScaffold title="编辑菜品">
        <Text style={[typography.body, styles.loading]}>正在把这道菜的笔记翻出来…</Text>
      </StackScaffold>
    );
  }

  // 属主校验（v1.1）：只有 `createdBy === 我` 的菜才能进编辑页。
  // 看家人的菜请走详情页只读浏览，不要在这里给出一个能改但保存会被拒的表单。
  if (isEditing && detail && detail.createdBy !== userId) {
    return (
      <StackScaffold title="编辑菜品">
        <EmptyState
          illustration="empty-menu"
          title="这是家人的菜"
          description={`「${detail.name}」属于 ${
            detail.ownerNickname ?? '另一位家人'
          }，只有 TA 本人能修改。你可以在详情页查看做法并加入购物车。`}
          actionLabel="去看这道菜"
          onAction={() => router.replace({ pathname: '/dish/[dishId]', params: { dishId } })}
        />
      </StackScaffold>
    );
  }

  return (
    <StackScaffold
      title={isEditing ? '编辑菜品' : '新建菜品'}
      subtitle={isEditing ? '改完记得保存，家人刷新就能看到' : '配料写得越细，买菜清单越准'}
      headerRight={
        <Button
          label="保存"
          size="sm"
          loading={saving}
          onPress={() => {
            void save();
          }}
        />
      }
      footer={
        <>
          <Button
            label={isEditing ? '保存修改' : '存进菜库'}
            size="lg"
            fullWidth
            loading={saving}
            onPress={() => {
              void save();
            }}
          />
          {isEditing ? (
            <Button label="删除这道菜" variant="danger" size="md" fullWidth onPress={confirmDelete} />
          ) : null}
        </>
      }
    >
      {/* 封面 */}
      <Card padding={space.md} style={styles.section}>
        <Text style={styles.sectionTitle}>封面图</Text>
        <View style={styles.coverRow}>
          <View style={styles.coverBox}>
            {coverUri ? (
              <Image source={{ uri: coverUri }} style={styles.coverImage} resizeMode="cover" />
            ) : (
              <View style={styles.coverPlaceholder}>
                <Text style={styles.coverChar}>{name.trim().slice(0, 1) || '菜'}</Text>
              </View>
            )}
          </View>
          <View style={styles.coverActions}>
            <Button
              label="拍一张"
              variant="secondary"
              size="sm"
              loading={uploading}
              onPress={() => {
                void pickImage('camera');
              }}
            />
            <Button
              label="从相册选"
              variant="secondary"
              size="sm"
              loading={uploading}
              onPress={() => {
                void pickImage('library');
              }}
            />
            {coverUri ? (
              <Button
                label="去掉封面"
                variant="ghost"
                size="sm"
                onPress={() => {
                  setCoverUri(null);
                  setCoverUrl(null);
                }}
              />
            ) : null}
          </View>
        </View>
        <Text style={[typography.caption, styles.hint]}>
          会自动压到长边 1600px、JPEG 质量 0.7，省流量也不糊。
        </Text>
      </Card>

      {/* 基本信息 */}
      <Card padding={space.md} style={styles.section}>
        <Text style={styles.sectionTitle}>基本信息</Text>
        <Text style={[typography.caption, styles.fieldLabel]}>菜名</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="比如：红烧排骨"
          placeholderTextColor={colors.inkMuted}
          maxLength={50}
          style={styles.input}
        />

        <Text style={[typography.caption, styles.fieldLabel]}>分类</Text>
        <View style={styles.chipRow}>
          {DISH_CATEGORIES.map((item) => {
            const active = category === item;
            return (
              <Pressable
                key={item}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setCategory(item)}
                style={[styles.chip, active ? styles.chipActive : null]}
              >
                <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                  {DISH_CATEGORY_LABELS[item]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[typography.caption, styles.fieldLabel]}>适用餐次</Text>
        <View style={styles.chipRow}>
          {MEAL_TYPE_OPTIONS.map((option) => {
            const active = mealTypesToOption(mealTypes) === option.key;
            return (
              <Pressable
                key={option.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setMealTypes([...option.mealTypes])}
                style={[styles.chip, active ? styles.chipActive : null]}
              >
                <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={[typography.caption, styles.hint]}>
          早餐菜只出现在早餐菜单里，午/晚餐菜只出现在午/晚餐菜单里。
        </Text>

        <Text style={[typography.caption, styles.fieldLabel]}>预计耗时（分钟）</Text>
        <TextInput
          value={prepTime}
          onChangeText={(text) => setPrepTime(text.replace(/[^0-9]/g, ''))}
          placeholder="30"
          placeholderTextColor={colors.inkMuted}
          keyboardType="number-pad"
          maxLength={3}
          style={styles.input}
        />
      </Card>

      {/* P31-1 配料行编辑器 */}
      <Card padding={space.md} style={styles.section}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>配料表</Text>
          <Text style={[typography.caption, styles.hint]}>
            {ingredients.filter((row) => row.displayName.trim().length > 0).length} 行
          </Text>
        </View>

        {ingredientSuggestions.length > 0 ? (
          <>
            <Text style={[typography.caption, styles.fieldLabel]}>家里用过的食材（点一下加一行）</Text>
            <View style={styles.chipRow}>
              {ingredientSuggestions.map(([displayName, preset]) => (
                <Pressable
                  key={displayName}
                  accessibilityRole="button"
                  onPress={() =>
                    setIngredients((rows) => [
                      ...rows,
                      {
                        key: nextKey('ing'),
                        displayName,
                        amount: '',
                        unit: preset.unit,
                        category: preset.category,
                        isPantryStaple: false,
                      },
                    ])
                  }
                  style={styles.chip}
                >
                  <Text style={styles.chipText}>{displayName}</Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}

        {ingredients.map((row, index) => (
          <View key={row.key} style={styles.ingredientWell}>
            <View style={styles.ingredientHead}>
              <Text style={styles.ingredientIndex}>第 {index + 1} 行</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="删除这一行配料"
                onPress={() =>
                  setIngredients((rows) =>
                    rows.length === 1 ? [emptyIngredient()] : rows.filter((r) => r.key !== row.key),
                  )
                }
                style={styles.removeBtn}
              >
                <X size={16} strokeWidth={1.75} color={colors.cinnabar} />
              </Pressable>
            </View>

            <TextInput
              value={row.displayName}
              onChangeText={(text) => patchIngredient(row.key, { displayName: text })}
              placeholder="食材名，比如：猪排骨"
              placeholderTextColor={colors.inkMuted}
              maxLength={40}
              style={styles.wellInput}
            />

            <View style={styles.amountRow}>
              {isFuzzyUnit(row.unit) ? (
                <View style={styles.fuzzyBox}>
                  <Text style={[typography.caption, styles.fuzzyText]}>
                    「{row.unit}」不需要填数量
                  </Text>
                </View>
              ) : (
                <TextInput
                  value={row.amount}
                  onChangeText={(text) => patchIngredient(row.key, { amount: text })}
                  placeholder="数量"
                  placeholderTextColor={colors.inkMuted}
                  keyboardType="decimal-pad"
                  maxLength={7}
                  style={[styles.wellInput, styles.amountInput]}
                />
              )}
              <TextInput
                value={row.unit}
                onChangeText={(text) => patchIngredient(row.key, { unit: text })}
                placeholder="单位"
                placeholderTextColor={colors.inkMuted}
                maxLength={6}
                style={[styles.wellInput, styles.unitInput]}
              />
            </View>

            <View style={styles.chipRow}>
              {UNIT_PRESETS.map((unit) => {
                const active = row.unit === unit;
                return (
                  <Pressable
                    key={unit}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => patchIngredient(row.key, { unit })}
                    style={[styles.wellChip, active ? styles.chipActive : null]}
                  >
                    <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                      {unit}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.chipRow}>
              {(['MAIN', 'AUXILIARY', 'SEASONING'] as IngredientCategory[]).map((item) => {
                const active = row.category === item;
                return (
                  <Pressable
                    key={item}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => patchIngredient(row.key, { category: item })}
                    style={[styles.wellChip, active ? styles.chipActive : null]}
                  >
                    <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                      {INGREDIENT_CATEGORY_LABELS[item]}
                    </Text>
                  </Pressable>
                );
              })}
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: row.isPantryStaple }}
                onPress={() =>
                  patchIngredient(row.key, { isPantryStaple: !row.isPantryStaple })
                }
                style={[styles.wellChip, styles.pantryToggle, row.isPantryStaple ? styles.chipPantry : null]}
              >
                {row.isPantryStaple ? (
                  <CheckSquare size={14} strokeWidth={1.75} color={colors.onCinnabar} />
                ) : (
                  <Square size={14} strokeWidth={1.75} color={colors.inkSoft} />
                )}
                <Text
                  style={[styles.chipText, row.isPantryStaple ? styles.chipTextActive : null]}
                >
                  常备调料
                </Text>
              </Pressable>
            </View>
          </View>
        ))}

        <Button
          label="添加配料"
          leftIcon={<Plus size={16} strokeWidth={1.75} color={colors.ink} />}
          variant="secondary"
          size="md"
          fullWidth
          onPress={() => setIngredients((rows) => [...rows, emptyIngredient()])}
        />
      </Card>

      {/* 心得 */}
      <Card padding={space.md} style={styles.section}>
        <Text style={styles.sectionTitle}>我的心得 / 做法</Text>
        <TextInput
          value={notes}
          onChangeText={setNotes}
          placeholder="糖色是关键，冰糖小火 80 秒就够…"
          placeholderTextColor={colors.inkMuted}
          maxLength={5000}
          multiline
          style={[styles.input, styles.textArea]}
        />
        <Text style={[typography.caption, styles.hint]}>
          这段文字会在菜品详情置顶展示，做菜时也会出现在厨房模式里。
        </Text>
      </Card>

      {/* P31-2 教学外链 */}
      <Card padding={space.md} style={styles.section}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>教学链接</Text>
          <Text style={[typography.caption, styles.hint]}>{links.length} 条</Text>
        </View>

        {links.map((row) => (
          <View key={row.key} style={styles.ingredientWell}>
            <View style={styles.ingredientHead}>
              <TagBadge label={EXTERNAL_LINK_PLATFORM_LABELS[row.platform]} tone="ink" />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="删除这条链接"
                onPress={() => setLinks((rows) => rows.filter((r) => r.key !== row.key))}
                style={styles.removeBtn}
              >
                <X size={16} strokeWidth={1.75} color={colors.cinnabar} />
              </Pressable>
            </View>

            <View style={styles.chipRow}>
              {EXTERNAL_LINK_PLATFORMS.map((platform) => {
                const active = row.platform === platform;
                return (
                  <Pressable
                    key={platform}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => patchLink(row.key, { platform })}
                    style={[styles.wellChip, active ? styles.chipActive : null]}
                  >
                    <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                      {EXTERNAL_LINK_PLATFORM_LABELS[platform]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <TextInput
              value={row.title}
              onChangeText={(text) => patchLink(row.key, { title: text })}
              placeholder="链接标题，比如：老饭骨 · 红烧排骨"
              placeholderTextColor={colors.inkMuted}
              maxLength={80}
              style={styles.wellInput}
            />
            <TextInput
              value={row.url}
              onChangeText={(text) => patchLink(row.key, { url: text })}
              placeholder="https://…"
              placeholderTextColor={colors.inkMuted}
              autoCapitalize="none"
              keyboardType="url"
              maxLength={300}
              style={[
                styles.wellInput,
                row.url.trim().length > 0 && !isValidUrl(row.url) ? styles.inputError : null,
              ]}
            />
            {row.url.trim().length > 0 && !isValidUrl(row.url) ? (
              <Text style={styles.errorText}>要以 http:// 或 https:// 开头</Text>
            ) : null}
          </View>
        ))}

        <Button
          label="添加教学链接"
          leftIcon={<Plus size={16} strokeWidth={1.75} color={colors.ink} />}
          variant="secondary"
          size="md"
          fullWidth
          onPress={() =>
            setLinks((rows) => [
              ...rows,
              { key: nextKey('link'), platform: 'BILIBILI', title: '', url: '' },
            ])
          }
        />
        <Text style={[typography.caption, styles.hint]}>
          家人点链接会用系统浏览器或对应 App 打开，不做内嵌网页。
        </Text>
      </Card>
    </StackScaffold>
  );
}

const styles = StyleSheet.create({
  loading: {
    color: colors.inkMuted,
    textAlign: 'center',
    paddingVertical: space.xxl,
  },
  section: {
    gap: space.xs,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  sectionTitle: {
    fontFamily: fonts.brand,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.ink,
  },
  fieldLabel: {
    color: colors.inkSoft,
    marginTop: space.xxs,
  },
  hint: {
    color: colors.inkMuted,
  },
  coverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  coverBox: {
    width: 104,
    height: 104,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  coverImage: {
    width: '100%',
    height: '100%',
  },
  coverPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverChar: {
    fontFamily: fonts.brand,
    fontSize: 40,
    color: colors.ink,
    opacity: 0.8,
  },
  coverActions: {
    flex: 1,
    gap: 6,
    alignItems: 'flex-start',
  },
  input: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.bgSunken,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minHeight: touch.min,
  },
  wellInput: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.lineStrong,
    borderRadius: radius.control,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minHeight: touch.min,
  },
  inputError: {
    borderWidth: hairline,
    borderColor: colors.cinnabar,
    backgroundColor: colors.cinnabarWash,
  },
  textArea: {
    minHeight: 104,
    textAlignVertical: 'top',
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.bgSunken,
    borderWidth: hairline,
    borderColor: colors.line,
    minHeight: touch.min,
    justifyContent: 'center',
  },
  wellChip: {
    paddingHorizontal: space.sm,
    paddingVertical: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.bgCard,
    borderWidth: hairline,
    borderColor: colors.line,
    minHeight: touch.min,
    justifyContent: 'center',
  },
  pantryToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chipActive: {
    backgroundColor: colors.cinnabar,
    borderColor: colors.cinnabar,
  },
  chipPantry: {
    backgroundColor: colors.moss,
    borderColor: colors.moss,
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
  ingredientWell: {
    gap: 8,
    borderRadius: radius.sm,
    padding: space.sm,
    backgroundColor: colors.bgSunken,
    marginTop: space.xxs,
  },
  ingredientHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ingredientIndex: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '600',
    color: colors.inkMuted,
    letterSpacing: 0.5,
  },
  removeBtn: {
    minWidth: touch.min,
    minHeight: touch.min,
    marginRight: -space.xs,
    marginVertical: -space.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  amountInput: {
    flex: 1,
  },
  unitInput: {
    width: 84,
  },
  fuzzyBox: {
    flex: 1,
    minHeight: touch.min,
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    borderRadius: radius.control,
    backgroundColor: colors.bgCard,
  },
  fuzzyText: {
    color: colors.inkMuted,
  },
  errorText: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.cinnabar,
  },
});
