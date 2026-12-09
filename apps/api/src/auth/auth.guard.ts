import { Injectable, type CanActivate, type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { appConfig } from '../config/app-config';
import { IS_PUBLIC_KEY } from '../common/public.decorator';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const bearer: string | undefined = request.headers?.authorization?.startsWith('Bearer ')
      ? request.headers.authorization.slice(7)
      : undefined;
    const token: string | undefined = request.cookies?.[appConfig.cookieName] ?? bearer;

    if (!token) throw new UnauthorizedException('No session');

    let payload: { sub?: string };
    try {
      payload = await this.jwt.verifyAsync(token, { secret: appConfig.jwtSecret });
    } catch {
      throw new UnauthorizedException('Session expired');
    }

    if (!payload.sub) throw new UnauthorizedException('Invalid session');
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) throw new UnauthorizedException('Invalid session');

    request.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      company: user.company,
      role: user.role,
    };
    return true;
  }
}
