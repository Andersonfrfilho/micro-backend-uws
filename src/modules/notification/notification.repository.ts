import { ObjectId } from 'mongodb';
import { getMongoDB } from '@providers/database/mongo/connection';
import { Errors } from '@core/errors/app-error';

export interface Notification {
  _id?: ObjectId;
  id?: string;
  userId: string;
  title: string;
  message: string;
  type: 'info' | 'warning' | 'error' | 'success';
  read: boolean;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt?: Date;
}

export interface CreateNotificationInput {
  userId: string;
  title: string;
  message: string;
  type: 'info' | 'warning' | 'error' | 'success';
  metadata?: Record<string, unknown>;
}

export interface UpdateNotificationInput {
  title?: string;
  message?: string;
  type?: 'info' | 'warning' | 'error' | 'success';
  metadata?: Record<string, unknown>;
}

function toResponse(doc: Notification & { _id: ObjectId }) {
  const { _id, ...rest } = doc;
  return { ...rest, id: _id.toHexString() };
}

function collection() {
  return getMongoDB().collection<Notification>('notifications');
}

export const notificationRepository = {
  async findAll(userId?: string) {
    const filter = userId ? { userId } : {};
    const docs = await collection().find(filter).sort({ createdAt: -1 }).toArray();
    return docs.map((d) => toResponse(d as any));
  },

  async findById(id: string) {
    const doc = await collection().findOne({ _id: new ObjectId(id) });
    if (!doc) return null;
    return toResponse(doc as any);
  },

  async create(input: CreateNotificationInput) {
    const now = new Date();
    const result = await collection().insertOne({
      ...input,
      read: false,
      createdAt: now,
    });
    const doc = await collection().findOne({ _id: result.insertedId });
    return toResponse(doc as any);
  },

  async update(id: string, data: UpdateNotificationInput) {
    const result = await collection().findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: { ...data, updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!result) throw Errors.notificationNotFound();
    return toResponse(result as any);
  },

  async markAsRead(id: string) {
    const result = await collection().findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: { read: true, updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!result) throw Errors.notificationNotFound();
    return toResponse(result as any);
  },

  async markAllAsRead(userId: string) {
    await collection().updateMany(
      { userId, read: false },
      { $set: { read: true, updatedAt: new Date() } },
    );
  },

  async delete(id: string): Promise<void> {
    const result = await collection().deleteOne({ _id: new ObjectId(id) });
    if (result.deletedCount === 0) throw Errors.notificationNotFound();
  },
};
