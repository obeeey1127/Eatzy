import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
} from '@nestjs/websockets';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { WS_EVENTS, WsClientAuthSchema } from '@eatzy/shared';
import { REPOSITORIES, type Repositories } from '../db/repositories/ports';
import { TokenService } from '../auth/token.service';
import { RealtimeService } from './realtime.service';

/** 握手后允许的鉴权窗口（docs/03 §10：5s 内未通过即断开）。 */
export const AUTH_TIMEOUT_MS = 5_000;

interface AuthedSocket extends Socket {
  data: {
    userId?: string;
    familyIds?: string[];
    authTimer?: NodeJS.Timeout;
    authenticated?: boolean;
  };
}

/**
 * WebSocket 实时网关（docs/03 §10 / docs/01 §7）。
 *
 * 握手流程：
 * 1. 连接后 5s 内必须发送 `{"type":"AUTH","token":"<access_token>"}`；
 * 2. 校验 Access Token → 查用户所有 active 家庭 → 自动 join `family:{fid}`；
 * 3. 回 `AUTH_OK`（失败回 `AUTH_ERROR` 并断开）。
 */
@Injectable()
@WebSocketGateway({ path: '/ws', cors: { origin: true } })
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    @Inject(REPOSITORIES) private readonly repos: Repositories,
    private readonly tokens: TokenService,
    private readonly realtime: RealtimeService,
  ) {}

  afterInit(server: Server): void {
    this.realtime.attachServer(server);
  }

  handleConnection(socket: AuthedSocket, timeoutMs = AUTH_TIMEOUT_MS): void {
    socket.data.authenticated = false;
    const timer = setTimeout(() => {
      if (!socket.data.authenticated) {
        this.logger.debug(`ws auth timeout: ${socket.id}`);
        socket.emit(WS_EVENTS.AUTH_ERROR, { reason: 'AUTH_TIMEOUT' });
        socket.disconnect(true);
      }
    }, timeoutMs);
    // 不让定时器阻止进程退出（测试友好）。
    if (typeof timer.unref === 'function') timer.unref();
    socket.data.authTimer = timer;
  }

  /** 处理客户端 AUTH 消息（socket.io 事件名与 type 均为 AUTH）。 */
  @SubscribeMessage(WS_EVENTS.AUTH)
  async onAuth(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() body: unknown,
  ): Promise<boolean> {
    return this.handleAuth(socket, body);
  }

  /** 处理客户端 AUTH 消息。返回是否成功（便于单测断言）。 */
  async handleAuth(socket: AuthedSocket, raw: unknown): Promise<boolean> {
    const parsed = WsClientAuthSchema.safeParse(raw);
    if (!parsed.success) {
      this.failAuth(socket, 'INVALID_MESSAGE');
      return false;
    }

    const claims = this.tokens.verifyAccessToken(parsed.data.token);
    if (!claims) {
      this.failAuth(socket, 'INVALID_TOKEN');
      return false;
    }

    const user = await this.repos.users.findById(claims.sub);
    if (!user || user.status === 'deleted') {
      this.failAuth(socket, 'INVALID_TOKEN');
      return false;
    }

    const families = await this.repos.families.listActiveForUser(user.id);
    const familyIds = families.map((f) => f.family.id);
    for (const fid of familyIds) {
      await socket.join(this.realtime.familyRoom(fid));
    }
    // v2.0：加入个人房间，站内通知只投递到本人（不泄露给其他家庭成员）。
    await socket.join(this.realtime.userRoom(user.id));

    socket.data.userId = user.id;
    socket.data.familyIds = familyIds;
    socket.data.authenticated = true;
    if (socket.data.authTimer) clearTimeout(socket.data.authTimer);

    socket.emit(WS_EVENTS.AUTH_OK, {
      userId: user.id,
      families: familyIds.map((fid) => ({ familyId: fid })),
    });
    return true;
  }

  handleDisconnect(socket: AuthedSocket): void {
    if (socket.data.authTimer) clearTimeout(socket.data.authTimer);
  }

  private failAuth(socket: AuthedSocket, reason: string): void {
    socket.emit(WS_EVENTS.AUTH_ERROR, { reason });
    socket.disconnect(true);
  }
}
