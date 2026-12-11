import { Body, Controller, Get, Param, Post, Res, StreamableFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, ValidateNested } from 'class-validator';
import { diskStorage } from 'multer';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Response } from 'express';
import { CurrentUser } from '../common/auth';
import type { AuthUser } from '../common/auth';
import { ImportService } from './import.service';

class DecisionDto {
  @IsString() fileId: string;
  @IsBoolean() monthConfirmed: boolean;
  @IsOptional() @IsBoolean() agentConfirmed?: boolean;
  @IsOptional() @IsIn(['import_all', 'replace_file']) multiMonth?: 'import_all' | 'replace_file';
  @IsOptional() @IsIn(['append', 'replace']) repeatAction?: 'append' | 'replace';
  @IsOptional() @IsBoolean() includeDuplicates?: boolean;
}
class ConfirmDto { @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => DecisionDto) decisions: DecisionDto[]; }

@Controller('imports')
export class ImportController {
  constructor(private imports: ImportService) {}

  @Post('upload')
  @UseInterceptors(FilesInterceptor('files', 10, {
    storage: diskStorage({ destination: (_req, _file, callback) => { const dir = path.resolve(process.env.STORAGE_DIR || './storage', 'tmp'); mkdirSync(dir, { recursive: true }); callback(null, dir); }, filename: (_req, file, callback) => callback(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${path.extname(file.originalname)}`) }),
    limits: { fileSize: 20 * 1024 * 1024, files: 10 },
  }))
  upload(@CurrentUser() user: AuthUser, @UploadedFiles() files: Express.Multer.File[], @Body('ownerMembershipId') ownerMembershipId?: string) {
    return this.imports.upload(user, files || [], ownerMembershipId);
  }

  @Get('batches/:id') batch(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.imports.getBatch(user, id); }
  @Post('batches/:id/confirm') confirm(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ConfirmDto) { return this.imports.confirm(user, id, dto.decisions); }
  @Post('batches/:id/cancel') cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.imports.cancel(user, id); }
  @Get() history(@CurrentUser() user: AuthUser) { return this.imports.history(user); }

  @Get(':id/download')
  async download(@CurrentUser() user: AuthUser, @Param('id') id: string, @Res({ passthrough: true }) response: Response) {
    const file = await this.imports.download(user, id);
    response.set({ 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`, 'Cache-Control': 'private, no-store' });
    return new StreamableFile(this.imports.fileStream(file.storageKey));
  }
}
