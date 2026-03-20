import {
  Body,
  Controller,
  Delete,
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
import { RequirePermissions } from '../authorization/decorators/permissions.decorator';
import { PermissionsGuard } from '../authorization/guards/permissions.guard';
import { PERMISSIONS } from '../authorization/permissions.constants';
import { CartItemsService } from './cart-items.service';
import { CreateCartItemDto } from './dto/create-cart-item.dto';
import { UpdateCartItemDto } from './dto/update-cart-item.dto';

@UseGuards(JwtAccessGuard, PermissionsGuard)
@Controller('cart-items')
export class CartItemsController {
  constructor(private readonly cartItemsService: CartItemsService) {}

  @RequirePermissions(PERMISSIONS.CARTS.UPDATE_OWN)
  @Post()
  create(
    @Body() dto: CreateCartItemDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.cartItemsService.create(dto, currentUser);
  }

  @RequirePermissions(PERMISSIONS.CARTS.READ_OWN)
  @Get()
  findAll(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.cartItemsService.findAll(currentUser);
  }

  @RequirePermissions(PERMISSIONS.CARTS.UPDATE_OWN)
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCartItemDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.cartItemsService.update(id, dto, currentUser);
  }

  @RequirePermissions(PERMISSIONS.CARTS.UPDATE_OWN)
  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.cartItemsService.remove(id, currentUser);
  }

  @RequirePermissions(PERMISSIONS.CARTS.UPDATE_OWN)
  @Delete()
  clear(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.cartItemsService.clear(currentUser);
  }
}
