import { Controller, Get, Inject } from '@nestjs/common';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  // Injected by token and typed by the one method used (ISP), as the other controllers are.
  constructor(
    @Inject(AppService)
    private readonly appService: Pick<AppService, 'getHello'>,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }
}
