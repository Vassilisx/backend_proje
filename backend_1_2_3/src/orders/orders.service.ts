import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { AuthorizationService } from '../authorization/authorization.service';
import { PERMISSIONS } from '../authorization/permissions.constants';
import { PrismaService } from '../common/prisma/prisma.service';
import {
  orderWithRelationsInclude,
  serializeOrder,
} from '../common/serializers';
import { UpdateOrderDto } from './dto/update-order.dto';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorizationService: AuthorizationService,
  ) {}

  async create(currentUser: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const cartItems = await tx.cartItem.findMany({
        where: { userId: currentUser.userId },
        include: {
          product: true,
        },
      });

      if (cartItems.length === 0) {
        throw new BadRequestException('Cart is empty.');
      }

      for (const cartItem of cartItems) {
        if (cartItem.product.stockQuantity < cartItem.quantity) {
          throw new BadRequestException(
            `Insufficient stock for product ${cartItem.product.name}.`,
          );
        }
      }

      for (const cartItem of cartItems) {
        const updatedProduct = await tx.product.updateMany({
          where: {
            id: cartItem.productId,
            stockQuantity: {
              gte: cartItem.quantity,
            },
          },
          data: {
            stockQuantity: {
              decrement: cartItem.quantity,
            },
          },
        });

        if (updatedProduct.count !== 1) {
          throw new BadRequestException(
            `Insufficient stock for product ${cartItem.product.name}.`,
          );
        }
      }

      const totalPrice = cartItems.reduce(
        (sum, item) => sum + Number(item.product.price) * item.quantity,
        0,
      );

      const order = await tx.order.create({
        data: {
          userId: currentUser.userId,
          totalPrice: new Prisma.Decimal(totalPrice.toFixed(2)),
          status: OrderStatus.PENDING,
          items: {
            create: cartItems.map((item) => ({
              productId: item.productId,
              quantity: item.quantity,
              unitPrice: item.product.price,
            })),
          },
        },
        include: orderWithRelationsInclude,
      });

      await tx.cartItem.deleteMany({
        where: { userId: currentUser.userId },
      });

      return serializeOrder(order);
    });
  }

  async findAll(currentUser: AuthenticatedUser) {
    const orders = await this.prisma.order.findMany({
      where: this.authorizationService.hasPermission(
        currentUser,
        PERMISSIONS.ORDERS.READ_ANY,
      )
        ? undefined
        : {
            userId: currentUser.userId,
          },
      include: orderWithRelationsInclude,
      orderBy: { createdAt: 'desc' },
    });

    return orders.map((order) => serializeOrder(order));
  }

  async findOne(id: string, currentUser: AuthenticatedUser) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: orderWithRelationsInclude,
    });

    if (!order) {
      throw new NotFoundException('Order was not found.');
    }

    this.authorizationService.assertOwnershipOrPermission({
      ownerId: order.userId,
      currentUserId: currentUser.userId,
      ownPermission: PERMISSIONS.ORDERS.READ_OWN,
      anyPermission: PERMISSIONS.ORDERS.READ_ANY,
      permissions: currentUser.permissions,
    });

    return serializeOrder(order);
  }

  async update(id: string, dto: UpdateOrderDto, currentUser: AuthenticatedUser) {
    const existingOrder = await this.prisma.order.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
      },
    });

    if (!existingOrder) {
      throw new NotFoundException('Order was not found.');
    }

    const canUpdateAny = this.authorizationService.hasPermission(
      currentUser,
      PERMISSIONS.ORDERS.UPDATE_ANY,
    );

    this.authorizationService.assertOwnershipOrPermission({
      ownerId: existingOrder.userId,
      currentUserId: currentUser.userId,
      ownPermission: PERMISSIONS.ORDERS.UPDATE_OWN,
      anyPermission: PERMISSIONS.ORDERS.UPDATE_ANY,
      permissions: currentUser.permissions,
    });

    if (!canUpdateAny && dto.status !== OrderStatus.CANCELLED) {
      throw new BadRequestException(
        'Users can only set their own orders to CANCELLED.',
      );
    }

    try {
      const order = await this.prisma.order.update({
        where: { id },
        data: {
          status: dto.status,
        },
        include: orderWithRelationsInclude,
      });

      return serializeOrder(order);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Order was not found.');
      }

      throw error;
    }
  }
}
