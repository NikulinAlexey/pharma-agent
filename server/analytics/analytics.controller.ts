import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../common/auth';
import type { AuthUser } from '../common/auth';
import { AnalyticsQuery, AnalyticsService } from './analytics.service';

@Controller('analytics')
export class AnalyticsController {
  constructor(private analytics: AnalyticsService) {}

  @Get() get(@CurrentUser() user: AuthUser, @Query() query: AnalyticsQuery) { return this.analytics.get(user, query); }

  @Get('report.pdf')
  async pdf(@CurrentUser() user: AuthUser, @Query() query: AnalyticsQuery, @Res() response: Response) {
    const document = await this.analytics.pdf(user, query);
    response.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="pharma-agent-${query.period || 'all'}.pdf"` });
    document.pipe(response);
  }
}
