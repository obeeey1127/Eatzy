import { Injectable } from '@nestjs/common';

export const CLOCK = Symbol('CLOCK');

/** 可注入时钟，让锁定/冷静期/过期的单测无需真实等待。 */
export interface Clock {
  now(): Date;
}

@Injectable()
export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}
