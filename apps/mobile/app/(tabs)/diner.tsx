/**
 * 兼容壳（v1.8）：食客的「点餐」Tab 已退役，点餐完全并入「三餐」看板。
 *
 * 为什么还要留着这个文件：
 *  Tab 用 `href: null` 隐藏后，深链 `/diner`（旧通知、旧二维码、旧收藏）依然会被路由解析，
 *  删掉文件就是 404。这里只做一次角色分流重定向：
 *   - 食客 → `/(tabs)/orders`（三餐，一站式点餐）；
 *   - 大厨 → `/(tabs)/kitchen`（厨房看板，大厨本来就没有点餐视角）。
 *
 * 用 `navigate` 语义的 Redirect（replace）而不是 push：返回栈里不该留一层「跳转中转页」。
 */
import { Redirect } from 'expo-router';

import { selectMyRole, useAppStore } from '../../src/store/useAppStore';

export default function DinerScreen() {
  const myRole = useAppStore(selectMyRole);

  if (myRole === 'CHEF') {
    return <Redirect href="/(tabs)/kitchen" />;
  }
  return <Redirect href="/(tabs)/orders" />;
}
