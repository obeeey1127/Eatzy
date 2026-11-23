import { Module } from '@nestjs/common';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';
import {
  NoopLoggingPushDispatcher,
  PUSH_DISPATCHER,
  PushDispatcherService,
} from './push-dispatcher.service';
import { TokenService } from '../auth/token.service';
import { CLOCK, SystemClock } from '../common/clock';

@Module({
  providers: [
    RealtimeGateway,
    RealtimeService,
    PushDispatcherService,
    { provide: PUSH_DISPATCHER, useClass: NoopLoggingPushDispatcher },
    TokenService,
    { provide: CLOCK, useClass: SystemClock },
  ],
  exports: [RealtimeService, PushDispatcherService],
})
export class RealtimeModule {}
