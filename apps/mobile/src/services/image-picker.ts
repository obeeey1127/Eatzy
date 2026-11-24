/**
 * 拍照 / 相册选图 + 压缩（菜品封面与个人头像共用）。
 *
 * 为什么单独抽出来：这两处都要「申请权限 → 选图 → 压到长边 ≤1600 / JPEG 0.7」，
 * 分开写会出现两套权限文案和两个压缩参数。返回值做成可判别的结果对象，
 * 页面只需要决定「失败时说哪句人话」，不用再处理 Expo 的各种边缘返回。
 */
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

export type ImagePickTarget = 'camera' | 'library';

export type ImagePickResult =
  | { status: 'picked'; uri: string; mimeType: string }
  | { status: 'cancelled' }
  | { status: 'denied'; target: ImagePickTarget }
  | { status: 'failed' };

export interface PickImageOptions {
  /** 长边上限，默认 1600（菜谱封面在手机上足够清晰） */
  maxEdge?: number;
  /** JPEG 质量，默认 0.7 */
  compress?: number;
}

export async function pickCompressedImage(
  target: ImagePickTarget,
  options: PickImageOptions = {},
): Promise<ImagePickResult> {
  const maxEdge = options.maxEdge ?? 1600;
  const compress = options.compress ?? 0.7;

  try {
    if (target === 'camera') {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        return { status: 'denied', target };
      }
    } else {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        return { status: 'denied', target };
      }
    }

    const picked =
      target === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });

    if (picked.canceled || picked.assets.length === 0) {
      return { status: 'cancelled' };
    }
    const asset = picked.assets[0];
    if (!asset) {
      return { status: 'cancelled' };
    }

    // 只缩不放：小图强行放大只会变糊，还白占存储
    const actions: ImageManipulator.Action[] = [];
    if (asset.width >= asset.height && asset.width > maxEdge) {
      actions.push({ resize: { width: maxEdge } });
    } else if (asset.height > asset.width && asset.height > maxEdge) {
      actions.push({ resize: { height: maxEdge } });
    }

    const manipulated = await ImageManipulator.manipulateAsync(asset.uri, actions, {
      compress,
      format: ImageManipulator.SaveFormat.JPEG,
    });

    return { status: 'picked', uri: manipulated.uri, mimeType: 'image/jpeg' };
  } catch {
    return { status: 'failed' };
  }
}
