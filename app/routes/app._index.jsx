import { data, useLoaderData, useActionData, useSubmit, Form } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import {
  Page,
  Layout,
  Text,
  Card,
  Button,
  BlockStack,
  TextField,
  Checkbox,
  DataTable,
  Banner,
  InlineGrid,
  Badge,
  InlineStack,
  Divider,
} from "@shopify/polaris";
import { useState, useEffect } from "react";

export async function loader({ request }) {
  let session = null;

  try {
    const authResult = await authenticate.admin(request);
    session = authResult.session;
  } catch (authError) {
    console.error("Authentication error in loader:", authError?.message);
    throw data({ error: "Unauthorized" }, { status: 401 });
  }

  const shop = session?.shop || "unknown-shop";

  let settings = null;
  let carts = [];

  try {
    if (prisma?.appSettings) {
      settings = await prisma.appSettings.findUnique({
        where: { shop },
      });
    }
  } catch (dbError) {
    console.warn(
      "AppSettings table not ready yet or query failed:",
      dbError?.message
    );
  }

  try {
    if (prisma?.abandonedCart) {
      carts = await prisma.abandonedCart.findMany({
        where: { shop },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
    }
  } catch (dbError) {
    console.warn(
      "AbandonedCart table not ready yet or query failed:",
      dbError?.message
    );
  }

  const totalCartsCount = carts.length;

  const recoveredCarts = carts.filter(
    (c) => c && (c.status === "recovered" || c.status === "RECOVERED")
  );
  const recoveredCount = recoveredCarts.length;

  const totalRecoveredRevenue = recoveredCarts.reduce(
    (acc, c) => acc + (parseFloat(c?.totalPrice) || 0),
    0
  );

  const pendingCarts = carts.filter(
    (c) => c && c.status !== "recovered" && c.status !== "RECOVERED"
  );
  const totalAmountAtRisk = pendingCarts.reduce(
    (acc, c) => acc + (parseFloat(c?.totalPrice) || 0),
    0
  );

  const conversionRate =
    totalCartsCount > 0
      ? ((recoveredCount / totalCartsCount) * 100).toFixed(1)
      : "0.0";

  return data({
    shop,
    settings: settings || {
      messageTemplate:
        "Hi {{name}}, we noticed you left items in your cart at {{shop}}. Complete your order here: {{url}}",
      isEnabled: true,
      enableAutomation: true,
    },
    carts: carts || [],
    metrics: {
      totalCartsCount,
      recoveredCount,
      conversionRate,
      totalRecoveredRevenue: totalRecoveredRevenue.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
      totalAmountAtRisk: totalAmountAtRisk.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    },
  });
}

export async function action({ request }) {
  let session = null;

  try {
    const authResult = await authenticate.admin(request);
    session = authResult.session;
  } catch (authError) {
    console.error("Authentication error in action:", authError?.message);
    return data({ error: "Unauthorized" }, { status: 401 });
  }

  const shop = session?.shop || "unknown-shop";
  const formData = await request.formData();
  const actionType = formData.get("actionType");

  if (actionType === "deleteCart") {
    const cartId = formData.get("cartId");
    try {
      if (prisma?.abandonedCart && cartId) {
        await prisma.abandonedCart.delete({
          where: { id: String(cartId) },
        });
      }
    } catch (err) {
      console.error("Failed to delete cart:", err?.message);
    }
    return data({ cartDeleted: true });
  }

  if (actionType === "addSampleCart") {
    const sampleId = `cart-${Date.now()}`;
    try {
      if (prisma?.abandonedCart) {
        await prisma.abandonedCart.create({
          data: {
            shop,
            checkoutId: sampleId,
            customerName: "Test Customer",
            phone: "260966000000",
            totalPrice: "120.00",
            checkoutUrl: `https://${shop}`,
            status: "abandoned",
          },
        });
      }
    } catch (err) {
      console.error("Failed to add sample cart:", err?.message);
    }
    return data({ cartAdded: true });
  }

  const messageTemplate = String(formData.get("messageTemplate") || "");
  const isEnabled = formData.get("isEnabled") === "true";
  const enableAutomation = formData.get("enableAutomation") === "true";

  try {
    if (prisma?.appSettings) {
      await prisma.appSettings.upsert({
        where: { shop },
        update: {
          messageTemplate,
          isEnabled,
          enableAutomation,
        },
        create: {
          shop,
          messageTemplate,
          isEnabled,
          enableAutomation,
        },
      });
    }
  } catch (err) {
    console.error("Failed to update app settings:", err?.message);
    return data({
      success: false,
      saveError: "Saving app settings to the database failed.",
    });
  }

  return data({ success: true });
}

export default function Index() {
  const { shop, settings, carts, metrics } = useLoaderData();
  const actionData = useActionData();
  const submit = useSubmit();

  const [formState, setFormState] = useState({
    messageTemplate: settings?.messageTemplate || "",
    isEnabled: settings?.isEnabled ?? true,
    enableAutomation: settings?.enableAutomation ?? true,
  });

  useEffect(() => {
    setFormState({
      messageTemplate: settings?.messageTemplate || "",
      isEnabled: settings?.isEnabled ?? true,
      enableAutomation: settings?.enableAutomation ?? true,
    });
  }, [settings]);

  const handleSubmit = (event) => {
    event.preventDefault();
    submit(
      {
        messageTemplate: formState.messageTemplate,
        isEnabled: String(formState.isEnabled),
        enableAutomation: String(formState.enableAutomation),
        actionType: "saveSettings",
      },
      { method: "POST" }
    );
  };

  const handleDeleteCart = (cartId) => {
    submit(
      {
        actionType: "deleteCart",
        cartId,
      },
      { method: "POST" }
    );
  };

  const handleAddSampleCart = () => {
    submit(
      {
        actionType: "addSampleCart",
      },
      { method: "POST" }
    );
  };

  const buildWhatsAppUrl = (
    phone = "",
    name = "Customer",
    cartUrl = `https://${shop}`
  ) => {
    const cleanPhone = String(phone || "").replace(/\D/g, "");
    const rawMessage =
      formState.messageTemplate ||
      "Hi {{name}}, complete your order here: {{url}}";

    const formattedMessage = rawMessage
      .replaceAll("{{name}}", name || "Customer")
      .replaceAll("{{shop}}", shop || "Store")
      .replaceAll("{{url}}", cartUrl);

    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
      formattedMessage
    )}`;
  };

  const rows = (carts || []).map((c) => [
    c.customerName || "Customer",
    c.phone || "N/A",
    `$${parseFloat(c.totalPrice || 0).toFixed(2)}`,
    <Badge
      tone={
        c.status === "recovered" || c.status === "RECOVERED"
          ? "success"
          : "attention"
      }
      key={`badge-${c.id}`}
    >
      {c.status || "abandoned"}
    </Badge>,
    new Date(c.createdAt || Date.now()).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    }),
    <InlineStack gap="200" key={`actions-${c.id}`}>
      <Button
        url={buildWhatsAppUrl(c.phone, c.customerName, c.checkoutUrl)}
        external
        variant="primary"
        size="slim"
      >
        Send WhatsApp
      </Button>
      <Button
        onClick={() => handleDeleteCart(c.id)}
        tone="critical"
        variant="tertiary"
        size="slim"
      >
        Delete
      </Button>
    </InlineStack>,
  ]);

  return (
    <Page title="RecoverCart" subtitle="WhatsApp Abandoned Cart Recovery">
      <BlockStack gap="500">
        {actionData?.success && (
          <Banner tone="success">
            <Text as="p">Settings saved.</Text>
          </Banner>
        )}
        {actionData?.saveError && (
          <Banner tone="critical">
            <Text as="p">{actionData.saveError}</Text>
          </Banner>
        )}
        {actionData?.cartDeleted && (
          <Banner tone="info">
            <Text as="p">Cart record removed.</Text>
          </Banner>
        )}
        {actionData?.cartAdded && (
          <Banner tone="success">
            <Text as="p">Sample abandoned cart added successfully.</Text>
          </Banner>
        )}

        <InlineGrid columns={{ xs: 1, sm: 4 }} gap="400">
          <Card padding="400">
            <BlockStack gap="100">
              <Text variant="headingSm" as="h3" tone="subdued">
                Recovered Revenue
              </Text>
              <Text variant="headingLg" as="p" tone="success">
                {`$${metrics?.totalRecoveredRevenue || "0.00"}`}
              </Text>
            </BlockStack>
          </Card>

          <Card padding="400">
            <BlockStack gap="100">
              <Text variant="headingSm" as="h3" tone="subdued">
                Conversion Rate
              </Text>
              <Text variant="headingLg" as="p">
                {`${metrics?.conversionRate || "0.0"}%`}
              </Text>
            </BlockStack>
          </Card>

          <Card padding="400">
            <BlockStack gap="100">
              <Text variant="headingSm" as="h3" tone="subdued">
                Revenue at Risk
              </Text>
              <Text variant="headingLg" as="p">
                {`$${metrics?.totalAmountAtRisk || "0.00"}`}
              </Text>
            </BlockStack>
          </Card>

          <Card padding="400">
            <BlockStack gap="100">
              <Text variant="headingSm" as="h3" tone="subdued">
                Status
              </Text>
              <InlineStack align="start" blockAlign="center" gap="200">
                <Badge tone={formState.isEnabled ? "success" : "attention"}>
                  {formState.isEnabled ? "Active" : "Paused"}
                </Badge>
              </InlineStack>
            </BlockStack>
          </Card>
        </InlineGrid>

        <Layout>
          <Layout.Section>
            <Card>
              <Form onSubmit={handleSubmit}>
                <BlockStack gap="400">
                  <Text variant="headingMd" as="h2">
                    Message Template & Automation
                  </Text>

                  <Checkbox
                    label="Enable WhatsApp Recovery"
                    checked={formState.isEnabled}
                    onChange={(val) =>
                      setFormState({ ...formState, isEnabled: val })
                    }
                  />

                  <TextField
                    label="Recovery Message"
                    value={formState.messageTemplate}
                    onChange={(val) =>
                      setFormState({ ...formState, messageTemplate: val })
                    }
                    multiline={3}
                    helpText="Dynamic placeholders: {{name}}, {{shop}}, {{url}}"
                  />

                  <Divider />

                  <Checkbox
                    label="Enable Automated Drip Reminders"
                    checked={formState.enableAutomation}
                    onChange={(val) =>
                      setFormState({ ...formState, enableAutomation: val })
                    }
                    helpText="Automatically queues secondary reminders for unrecovered carts."
                  />

                  <InlineStack align="end" gap="300">
                    <Button onClick={handleAddSampleCart} variant="plain">
                      Add Sample Cart
                    </Button>
                    <Button submit variant="primary">
                      Save Settings
                    </Button>
                  </InlineStack>
                </BlockStack>
              </Form>
            </Card>
          </Layout.Section>

          <Layout.Section>
            <Card>
              <BlockStack gap="300">
                <Text variant="headingMd" as="h2">
                  Abandoned Checkouts
                </Text>
                {rows.length > 0 ? (
                  <DataTable
                    columnContentTypes={[
                      "text",
                      "text",
                      "text",
                      "text",
                      "text",
                      "numeric",
                    ]}
                    headings={[
                      "Customer",
                      "Phone",
                      "Total",
                      "Status",
                      "Time",
                      "Action",
                    ]}
                    rows={rows}
                  />
                ) : (
                  <Text as="p" tone="subdued">
                    No abandoned checkouts recorded yet.
                  </Text>
                )}
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>
      </BlockStack>
    </Page>
  );
}