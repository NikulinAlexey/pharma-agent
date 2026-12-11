import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Company, Membership, Role, User } from '@prisma/client';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export type AuthUser = User & {
  membership: Membership & { company: Company };
};

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser => context.switchToHttp().getRequest().user,
);

export const canManage = (user: AuthUser) =>
  (user.membership.role === Role.OWNER || user.membership.role === Role.ADMIN) && user.membership.status === 'ACTIVE';
