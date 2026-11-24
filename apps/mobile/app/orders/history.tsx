/**
 * 兼容壳（v1.8）：「餐次记录」已经提升为底部一级 Tab `/(tabs)/history`。
 *
 * 这里不复制一份列表，而是直接重定向：
 *   - 旧深链（分享出去的链接、通知里点开的地址）零 404；
 *   - 列表实现只有一份，以后改筛选/改卡片不会出现「Tab 里是新的、这里还是旧的」。
 */
import { Redirect } from 'expo-router';

export default function OrdersHistoryScreen() {
  return <Redirect href="/(tabs)/history" />;
}
