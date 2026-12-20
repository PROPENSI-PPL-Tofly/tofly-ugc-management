import { Controller, Get, Inject } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Controller('health')
export class HealthController {
  // Injected by token and typed by the one call made (ISP), as the other controllers are.
  constructor(
    @Inject(PrismaService)
    private readonly prisma: Pick<PrismaService, '$queryRaw'>,
  ) {}

  @Get()
  async check(): Promise<{ db: string }> {
    await this.prisma.$queryRaw`SELECT 1`;
    return { db: 'ok' };
  }
}
