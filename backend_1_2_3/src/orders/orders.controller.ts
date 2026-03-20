import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../authorization/decorators/permissions.decorator';
import { PermissionsGuard } from '../authorization/guards/permissions.guard';
import { PERMISSIONS } from '../authorization/permissions.constants';
import { OrdersService } from './orders.service';
import { UpdateOrderDto } from './dto/update-order.dto';

@UseGuards(JwtAccessGuard, PermissionsGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @RequirePermissions(PERMISSIONS.ORDERS.CREATE_OWN)
  @Post()
  create(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.ordersService.create(currentUser);
  }

  @RequireAnyPermissions(
    PERMISSIONS.ORDERS.READ_ANY,
    PERMISSIONS.ORDERS.READ_OWN,
  )
  @Get()
  findAll(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.ordersService.findAll(currentUser);
  }

  @RequireAnyPermissions(
    PERMISSIONS.ORDERS.READ_ANY,
    PERMISSIONS.ORDERS.READ_OWN,
  )
  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.ordersService.findOne(id, currentUser);
  }

  @RequireAnyPermissions(
    PERMISSIONS.ORDERS.UPDATE_ANY,
    PERMISSIONS.ORDERS.UPDATE_OWN,
  )
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrderDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.ordersService.update(id, dto, currentUser);
  }
}
