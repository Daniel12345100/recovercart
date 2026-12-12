/*
  Warnings:

  - Made the column `collaborator` on table `Session` required. This step will fail if there are existing NULL values in that column.
  - Made the column `emailVerified` on table `Session` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "isAnonymous" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "collaborator" SET NOT NULL,
ALTER COLUMN "emailVerified" SET NOT NULL;

-- CreateTable
CREATE TABLE "AbandonedCart" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "checkoutId" TEXT NOT NULL,
    "customerName" TEXT,
    "phone" TEXT NOT NULL,
    "totalPrice" TEXT NOT NULL,
    "checkoutUrl" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recoveredAt" TIMESTAMP(3),
    "recoverySource" TEXT DEFAULT 'MANUAL',
    "reminderCount" INTEGER DEFAULT 0,

    CONSTRAINT "AbandonedCart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppSettings" (
    "shop" TEXT NOT NULL,
    "whatsappToken" TEXT,
    "phoneNumberId" TEXT,
    "messageTemplate" TEXT NOT NULL DEFAULT 'Hi {{name}}, we noticed you left some great items in your cart at {{shop}}. Complete your order here: {{url}}',
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "discountPercentage" INTEGER DEFAULT 10,
    "enableAutomation" BOOLEAN DEFAULT false,

    CONSTRAINT "AppSettings_pkey" PRIMARY KEY ("shop")
);

-- CreateIndex
CREATE UNIQUE INDEX "AbandonedCart_checkoutId_key" ON "AbandonedCart"("checkoutId");
