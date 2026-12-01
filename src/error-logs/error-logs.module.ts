import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ErrorLogsController } from './error-logs.controller';
import { ErrorLogsService } from './error-logs.service';
import { AllExceptionsFilter } from './all-exceptions.filter';

@Module({
  controllers: [ErrorLogsController],
  providers: [
    ErrorLogsService,
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
  ],
  exports: [ErrorLogsService],
})
export class ErrorLogsModule {}
