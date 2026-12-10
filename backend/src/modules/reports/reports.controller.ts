import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { AdminRequest } from '../../common/auth/principal';
import { IdempotencyService } from '../../common/db/idempotency.service';
import { Doc } from '../../common/http/doc';
import { DailyReportsService } from './daily-reports.service';
import { ExportsService } from './exports.service';
import { ReportsService } from './reports.service';

const uuid = () => new ParseUUIDPipe();

@Controller('venues/:venueId')
export class ReportsController {
  constructor(private readonly reports: ReportsService, private readonly exports: ExportsService, private readonly idem: IdempotencyService, private readonly daily: DailyReportsService) {}

  @Get('reports') @Doc('getReports')
  getReports(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.reports.report(req.venue!, q); }

  @Get('report-runs') @Doc('listReportRuns')
  listRuns(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.daily.list(req.venue!, q); }

  @Get('report-runs/:id') @Doc('getReportRun')
  getRun(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.daily.get(req.venue!, id); }

  @Get('report-runs/:id/pdf') @Doc('downloadReportRunPdf')
  async runPdf(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string) {
    const { filename, data } = await this.daily.pdf(req.venue!, id);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return new StreamableFile(data, { type: 'application/pdf' });
  }

  @Get('calendar') @Doc('getCalendar')
  calendar(@Req() req: AdminRequest, @Query() q: Record<string, string>) { return this.reports.calendar(req.venue!, q); }

  @Post('exports') @HttpCode(202) @Doc('createExport')
  create(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    return this.idem.respond(req, res, body, 202, (tx) => this.exports.create(tx, req.venue!, req.principal!.userId, body));
  }

  @Get('exports/:id') @Doc('getExport')
  get(@Req() req: AdminRequest, @Param('id', uuid()) id: string) { return this.exports.get(req.venue!, id); }

  @Get('exports/:id/download') @Doc('downloadExport')
  download(@Req() req: AdminRequest, @Res({ passthrough: true }) res: Response, @Param('id', uuid()) id: string) {
    res.setHeader('Cache-Control', 'no-store');
    return this.exports.download(req.venue!, req.principal!.userId, id);
  }
}
