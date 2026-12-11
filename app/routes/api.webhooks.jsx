import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async () => {
  return new Response("Unauthorized", { status: 401 });
};

export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return new Response("Unauthorized", { status: 401 });
  }

  let webhookContext;
  try {
    webhookContext = await authenticate.webhook(request);
  } catch (error) {
    console.error("Webhook authentication failed:", error);
    return new Response("Unauthorized", { status: 401 });
  }

  const { topic, shop, payload } = webhookContext;
  const normalizedTopic = topic ? topic.toLowerCase().replaceAll("_", "/") : "";

  if (
    normalizedTopic === "shop/redact" ||
    normalizedTopic === "customers/data/request" ||
    normalizedTopic === "customers/data_request" ||
    normalizedTopic === "customers/redact"
  ) {
    console.log(`Acknowledged privacy webhook [${topic}] for shop: ${shop}`);
    return new Response("OK", { status: 200 });
  }

  try {
    if (normalizedTopic === "orders/create") {
      const checkoutTokenOrId = payload?.checkout_token || payload?.checkout_id;
      if (checkoutTokenOrId && prisma?.abandonedCart) {
        await prisma.abandonedCart.updateMany({
          where: {
            shop,
            checkoutId: String(checkoutTokenOrId),
          },
          data: {
            status: "recovered",
            recoveredAt: new Date(),
          },
        });
      }
      return new Response("OK", { status: 200 });
    }

    if (
      normalizedTopic === "checkouts/create" ||
      normalizedTopic === "checkouts/update"
    ) {
      const checkoutId = String(
        payload?.id || payload?.token || `checkout-${Date.now()}`
      );
      const rawPhone =
        payload?.phone ||
        payload?.billing_address?.phone ||
        payload?.shipping_address?.phone ||
        payload?.customer?.phone ||
        "N/A";
      const firstName =
        payload?.customer?.first_name ||
        payload?.billing_address?.first_name ||
        payload?.shipping_address?.first_name ||
        "Customer";
      const lastName =
        payload?.customer?.last_name ||
        payload?.billing_address?.last_name ||
        payload?.shipping_address?.last_name ||
        "";
      const customerName = `${firstName} ${lastName}`.trim();
      const totalPrice = String(
        payload?.total_price ?? payload?.subtotal_price ?? "0.00"
      );
      const checkoutUrl =
        payload?.abandoned_checkout_url ||
        payload?.web_url ||
        `https://${shop}/checkouts/${checkoutId}`;

      await prisma.abandonedCart.upsert({
        where: { checkoutId },
        update: {
          customerName,
          phone: String(rawPhone),
          totalPrice,
          checkoutUrl,
          status: "abandoned",
        },
        create: {
          shop,
          checkoutId,
          customerName,
          phone: String(rawPhone),
          totalPrice,
          checkoutUrl,
          status: "abandoned",
        },
      });
    }
  } catch (dbError) {
    console.error("Database error in webhook handler:", dbError.message);
  }

  return new Response("OK", { status: 200 });
};