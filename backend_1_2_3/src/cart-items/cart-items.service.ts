import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { PrismaService } from '../common/prisma/prisma.service';
import {
  cartItemWithProductInclude,
  serializeCartItem,
} from '../common/serializers';
import { CreateCartItemDto } from './dto/create-cart-item.dto';
import { UpdateCartItemDto } from './dto/update-cart-item.dto';

@Injectable()
export class CartItemsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateCartItemDto, currentUser: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({
        where: { id: dto.productId },
        select: { id: true, stockQuantity: true },
      });

      if (!product) {
        throw new NotFoundException('Product was not found.');
      }

      if (product.stockQuantity <= 0) {
        throw new BadRequestException('Product is out of stock.');
      }

      const existingCartItem = await tx.cartItem.findUnique({
        where: {
          userId_productId: {
            userId: currentUser.userId,
            productId: dto.productId,
          },
        },
      });

      const nextQuantity = (existingCartItem?.quantity ?? 0) + dto.quantity;

      if (nextQuantity > product.stockQuantity) {
        throw new BadRequestException(
          'Requested quantity exceeds available stock.',
        );
      }

      const cartItem = existingCartItem
        ? await tx.cartItem.update({
            where: { id: existingCartItem.id },
            data: { quantity: nextQuantity },
            include: cartItemWithProductInclude,
          })
        : await tx.cartItem.create({
            data: {
              userId: currentUser.userId,
              productId: dto.productId,
              quantity: dto.quantity,
            },
            include: cartItemWithProductInclude,
          });

      return serializeCartItem(cartItem);
    });
  }

  async findAll(currentUser: AuthenticatedUser) {
    const cartItems = await this.prisma.cartItem.findMany({
      where: { userId: currentUser.userId },
      include: cartItemWithProductInclude,
      orderBy: { createdAt: 'desc' },
    });

    return cartItems.map((cartItem) => serializeCartItem(cartItem));
  }

  async update(
    id: string,
    dto: UpdateCartItemDto,
    currentUser: AuthenticatedUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const cartItem = await tx.cartItem.findUnique({
        where: { id },
        include: {
          product: {
            select: {
              id: true,
              stockQuantity: true,
            },
          },
        },
      });

      if (!cartItem || cartItem.userId !== currentUser.userId) {
        throw new NotFoundException('Cart item was not found.');
      }

      if (dto.quantity > cartItem.product.stockQuantity) {
        throw new BadRequestException(
          'Requested quantity exceeds available stock.',
        );
      }

      const updatedCartItem = await tx.cartItem.update({
        where: { id },
        data: { quantity: dto.quantity },
        include: cartItemWithProductInclude,
      });

      return serializeCartItem(updatedCartItem);
    });
  }

  async remove(id: string, currentUser: AuthenticatedUser) {
    const result = await this.prisma.cartItem.deleteMany({
      where: {
        id,
        userId: currentUser.userId,
      },
    });

    if (result.count === 0) {
      throw new NotFoundException('Cart item was not found.');
    }

    return { success: true };
  }

  async clear(currentUser: AuthenticatedUser) {
    await this.prisma.cartItem.deleteMany({
      where: { userId: currentUser.userId },
    });

    return { success: true };
  }
}
