import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { IsOptional, IsString } from 'class-validator';
import { CurrentUser } from '../common/auth';
import type { AuthUser } from '../common/auth';
import { MapService } from './map.service';

class MapLinkDto { @IsString() matchKey: string; @IsString() sourceId: string; @IsOptional() @IsString() comment?: string; }

@Controller('map')
export class MapController {
  constructor(private map: MapService) {}
  @Get('regions') regions(@CurrentUser() user: AuthUser) { return this.map.regions(user); }
  @Get('regions/:slug') data(@CurrentUser() user: AuthUser, @Param('slug') slug: string, @Query('period') period?: string) { return this.map.data(user, slug, period); }
  @Post('links') link(@CurrentUser() user: AuthUser, @Body() dto: MapLinkDto) { return this.map.link(user, dto); }
  @Delete('links/:matchKey') unlink(@CurrentUser() user: AuthUser, @Param('matchKey') matchKey: string) { return this.map.unlink(user, matchKey); }
}
