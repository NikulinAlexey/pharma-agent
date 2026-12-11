import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { TeamService } from './team.service';
import { CurrentUser, Public } from '../common/auth';
import type { AuthUser } from '../common/auth';
import { Role } from '@prisma/client';

class InviteDto { @IsOptional() @IsInt() @Min(1) @Max(365) expiresInDays?: number; }
class JoinDto {
  @IsEmail() email: string;
  @IsString() @Length(8, 100) password: string;
  @IsString() @Length(2, 160) fullName: string;
  @IsString() @Length(2, 120) position: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() regionWork?: string;
}
class DecisionDto { @IsBoolean() approve: boolean; }
class RoleDto { @IsIn(['ADMIN', 'EMPLOYEE']) role: Role; }
class ActiveDto { @IsBoolean() active: boolean; }
class PasswordDto { @IsString() password: string; }
class DeleteCompanyDto extends PasswordDto { @IsString() companyName: string; }

@Controller()
export class TeamController {
  constructor(private team: TeamService) {}

  @Get('team') list(@CurrentUser() user: AuthUser) { return this.team.list(user); }
  @Get('company/invite') invite(@CurrentUser() user: AuthUser) { this.team.manager(user); return this.team.activeInvite(user.membership.companyId); }
  @Post('company/invite') replaceInvite(@CurrentUser() user: AuthUser, @Body() dto: InviteDto) { return this.team.replaceInvite(user, dto.expiresInDays); }
  @Post('company/invite/revoke') revokeInvite(@CurrentUser() user: AuthUser) { return this.team.revokeInvite(user); }

  @Public() @Get('invites/:token') publicInvite(@Param('token') token: string) { return this.team.publicInvite(token); }
  @Public() @Post('invites/:token/register') join(@Param('token') token: string, @Body() dto: JoinDto) { return this.team.registerByInvite(token, dto); }

  @Post('team/:id/decision') decision(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DecisionDto) { return this.team.approve(user, id, dto.approve); }
  @Post('team/:id/role') role(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: RoleDto) { return this.team.changeRole(user, id, dto.role); }
  @Post('team/:id/status') status(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ActiveDto) { return this.team.deactivate(user, id, dto.active); }
  @Post('company/transfer-ownership') transfer(@CurrentUser() user: AuthUser, @Body() dto: PasswordDto & { membershipId: string }) { return this.team.transferOwnership(user, dto.membershipId, dto.password); }
  @Post('company/delete') remove(@CurrentUser() user: AuthUser, @Body() dto: DeleteCompanyDto) { return this.team.scheduleDeletion(user, dto.companyName, dto.password); }
  @Post('company/restore') restore(@CurrentUser() user: AuthUser) { return this.team.restoreCompany(user); }
}
