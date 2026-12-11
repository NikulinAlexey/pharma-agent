import { Body, Controller, Get, Patch, Post, Req, Res } from '@nestjs/common';
import { IsEmail, IsOptional, IsString, Length, Matches } from 'class-validator';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { CurrentUser, Public } from '../common/auth';
import type { AuthUser } from '../common/auth';

class RegisterCompanyDto {
  @IsString() @Length(2, 160) companyName: string;
  @Matches(/^(?:\d{10}|\d{12})$/) inn: string;
  @IsString() @Length(2, 160) fullName: string;
  @IsEmail() email: string;
  @IsString() @Length(8, 100) password: string;
}
class LoginDto { @IsEmail() email: string; @IsString() password: string; }
class TokenDto { @IsString() token: string; }
class EmailDto { @IsEmail() email: string; }
class ResetDto extends TokenDto { @IsString() @Length(8, 100) password: string; }
class ProfileDto {
  @IsOptional() @IsString() @Length(2, 160) fullName?: string;
  @IsOptional() @IsString() @Length(0, 120) position?: string;
  @IsOptional() @IsString() @Length(0, 40) phone?: string;
  @IsOptional() @IsString() @Length(0, 120) city?: string;
  @IsOptional() @IsString() @Length(0, 160) regionWork?: string;
}
class PasswordChangeDto {
  @IsString() currentPassword: string;
  @IsString() @Length(8, 100) newPassword: string;
}
class EmailChangeDto {
  @IsEmail() email: string;
  @IsString() currentPassword: string;
}

const cookieOptions = (days: number) => ({ httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', maxAge: days * 86400000, path: '/' });

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public() @Post('register-company')
  registerCompany(@Body() dto: RegisterCompanyDto) { return this.auth.registerCompany(dto); }

  @Public() @Post('login')
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) response: Response) {
    const session = await this.auth.login(dto.email, dto.password);
    response.cookie('pharma_session', session.token, cookieOptions(session.days));
    return { ok: true };
  }

  @Post('logout')
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout((request as Request & { sessionId: string }).sessionId);
    response.clearCookie('pharma_session', { path: '/' });
    return { ok: true };
  }

  @Public() @Get('me')
  me(@CurrentUser() user: AuthUser | undefined) {
    if (!user) return null;
    return { id: user.id, email: user.email, membership: { ...user.membership, company: user.membership.company } };
  }

  @Patch('profile')
  updateProfile(@CurrentUser() user: AuthUser, @Body() dto: ProfileDto) { return this.auth.updateProfile(user, dto); }

  @Post('change-password')
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: PasswordChangeDto) {
    return this.auth.changePassword(user, dto.currentPassword, dto.newPassword);
  }

  @Post('change-email')
  changeEmail(@CurrentUser() user: AuthUser, @Body() dto: EmailChangeDto) {
    return this.auth.changeEmail(user, dto.email, dto.currentPassword);
  }

  @Public() @Post('verify-email') verifyEmail(@Body() dto: TokenDto) { return this.auth.verifyEmail(dto.token); }
  @Public() @Post('forgot-password') forgotPassword(@Body() dto: EmailDto) { return this.auth.requestReset(dto.email); }
  @Public() @Post('reset-password') resetPassword(@Body() dto: ResetDto) { return this.auth.resetPassword(dto.token, dto.password); }
}
