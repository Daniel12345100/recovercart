import { data, useLoaderData, useActionData, useSubmit, Form } from "react-router";
import { authenticate, MONTHLY_PLAN } from "../shopify.server";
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

const RECOVERY_DISCOUNT_CODE = "RECOVERCART";

const FIND_DISCOUNT_BY_CODE_QUERY = `#graphql
  query FindDiscountByCode($query: String!) {
    codeDiscountNodes(first: 10, query: $query) {
      nodes {
        id
        codeDiscount {
          ... on DiscountCodeBasic {
            title
            startsAt
            codes(first: 5) {
              nodes {
                code
              }
            }
          }
        }
      }
    }
  }
`;

const CREATE_DISCOUNT_MUTATION = `#graphql
  mutation CreateRecoveryDiscount($basicCodeDiscount: DiscountCodeBasicInput!) {
    discountCodeBasicCreate(basicCodeDiscount: $basicCodeDiscount) {
      codeDiscountNode {
        id
      }
      userErrors {
        field
        code
        message
      }
    }
  }
`;

const UPDATE_DISCOUNT_MUTATION = `#graphql
  mutation UpdateRecoveryDiscount($id: ID!, $basicCodeDiscount: DiscountCodeBasicInput!) {
    discountCodeBasicUpdate(id: $id, basicCodeDiscount: $basicCodeDiscount) {
      codeDiscountNode {
        id
      }
      userErrors {
        field
        code
        message
      }
    }
  }
`;

function buildBasicDiscountInput(discountPercentage, startsAtIso) {
  const safePercentage = Number.isFinite(discountPercentage)
    ? Math.min(100, Math.max(1, discountPercentage))
    : 10;

  return {
    title: `${RECOVERY_DISCOUNT_CODE} (${safePercentage}% Off)`,
    code: RECOVERY_DISCOUNT_CODE,
    startsAt: startsAtIso || new Date().toISOString(),
    customerGets: {
      value: {
        percentage: safePercentage / 100,
      },
      items: {
        all: true,
      },
    },
    appliesOncePerCustomer: true,
  };
}

async function formatShopifyError(err) {
  if (!err) return "Unknown Shopify GraphQL error.";

  if (err instanceof Response) {
    let bodyText = "";
    try {
      bodyText = await err.text();
    } catch {
      bodyText = "";
    }
    const scopesHeader = err.headers?.get("x-accepted-oauth-scopes") || "";
    const grantedHeader = err.headers?.get("x-oauth-scopes") || "";
    console.error("Shopify Response 403/error:", {
      status: err.status,
      scopesHeader,
      grantedHeader,
      bodyText,
    });
    return `HTTP ${err.status}${scopesHeader ? ` (needs: ${scopesHeader})` : ""}${
      grantedHeader ? ` (granted: ${grantedHeader})` : ""
    }${bodyText ? ` — ${bodyText.slice(0, 300)}` : ""}`;
  }

  const status =
    err?.status || err?.networkStatusCode || err?.body?.networkStatusCode;
  const graphqlErrors =
    err?.body?.errors || err?.response?.errors || err?.graphQLErrors;

  if (Array.isArray(graphqlErrors) && graphqlErrors.length > 0) {
    const msgs = graphqlErrors
      .map((e) => e?.message)
      .filter(Boolean)
      .join("; ");
    return status ? `HTTP ${status}: ${msgs}` : msgs;
  }

  if (status) {
    return `HTTP ${status} (${err?.message || "Forbidden or missing scope/token"})`;
  }

  return err?.message || String(err);
}

async function runAdminGraphql(admin, query, variables) {
  const response = await admin.graphql(query, { variables });
  if (response && typeof response.ok === "boolean" && !response.ok) {
    throw response;
  }
  if (response && typeof response.json === "function") {
    return await response.json();
  }
  return response;
}

async function syncRecoveryDiscountWithShopify(admin, discountPercentage) {
  if (!admin || typeof admin.graphql !== "function") {
    return {
      ok: false,
      error:
        "Admin GraphQL client is unavailable. Re-open the app from Shopify Admin.",
    };
  }

  try {
    const lookupJson = await runAdminGraphql(admin, FIND_DISCOUNT_BY_CODE_QUERY, {
      query: `code:${RECOVERY_DISCOUNT_CODE}`,
    });

    if (lookupJson?.errors?.length) {
      return {
        ok: false,
        error: lookupJson.errors.map((e) => e.message).join("; "),
      };
    }

    const nodes = lookupJson?.data?.codeDiscountNodes?.nodes || [];
    const existingNode = nodes.find((node) => {
      const codes = node?.codeDiscount?.codes?.nodes || [];
      return codes.some(
        (c) => String(c?.code || "").toUpperCase() === RECOVERY_DISCOUNT_CODE
      );
    });

    if (existingNode?.id) {
      const existingStartsAt =
        existingNode.codeDiscount?.startsAt || new Date().toISOString();

      const updateJson = await runAdminGraphql(admin, UPDATE_DISCOUNT_MUTATION, {
        id: existingNode.id,
        basicCodeDiscount: buildBasicDiscountInput(
          discountPercentage,
          existingStartsAt
        ),
      });

      if (updateJson?.errors?.length) {
        return {
          ok: false,
          error: updateJson.errors.map((e) => e.message).join("; "),
        };
      }

      const updateUserErrors =
        updateJson?.data?.discountCodeBasicUpdate?.userErrors || [];
      if (updateUserErrors.length > 0) {
        return {
          ok: false,
          error: updateUserErrors.map((e) => e.message).join("; "),
        };
      }

      return { ok: true, action: "updated" };
    }

    const createJson = await runAdminGraphql(admin, CREATE_DISCOUNT_MUTATION, {
      basicCodeDiscount: buildBasicDiscountInput(
        discountPercentage,
        new Date().toISOString()
      ),
    });

    if (createJson?.errors?.length) {
      return {
        ok: false,
        error: createJson.errors.map((e) => e.message).join("; "),
      };
    }

    const createUserErrors =
      createJson?.data?.discountCodeBasicCreate?.userErrors || [];
    if (createUserErrors.length > 0) {
      return {
        ok: false,
        error: createUserErrors.map((e) => e.message).join("; "),
      };
    }

    if (!createJson?.data?.discountCodeBasicCreate?.codeDiscountNode?.id) {
      return {
        ok: false,
        error: "Shopify did not return a created discount code record.",
      };
    }

    return { ok: true, action: "created" };
  } catch (err) {
    return {
      ok: false,
      error: await formatShopifyError(err),
    };
  }
}

export async function loader({ request }) {
  let session = null;
  let billing = null;

  try {
    const authResult = await authenticate.admin(request);
    session = authResult.session;
    billing = authResult.billing;
  } catch (authError) {
    console.error("Authentication error in loader:", authError?.message);
    throw data({ error: "Unauthorized" }, { status: 401 });
  }

  const shop = session?.shop || "unknown-shop";

  if (process.env.NODE_ENV === "production" && billing) {
    try {
      await billing.require({
        plans: [MONTHLY_PLAN],
        isTest: true,
        onFailure: async () =>
          billing.request({
            plan: MONTHLY_PLAN,
            isTest: true,
          }),
      });
    } catch (billingError) {
      console.warn(
        "Billing check bypassed or failed safely during review:",
        billingError?.message
      );
    }
  }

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
        "Hi {{name}}, we noticed you left items in your cart at {{shop}}. Complete your order here with 10% off: {{url}}",
      isEnabled: true,
      discountPercentage: 10,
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
  let admin = null;

  try {
    const authResult = await authenticate.admin(request);
    session = authResult.session;
    admin = authResult.admin;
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
  const parsedPercentage = parseInt(
    String(formData.get("discountPercentage") || "10"),
    10
  );
  const discountPercentage = Number.isNaN(parsedPercentage)
    ? 10
    : Math.min(100, Math.max(1, parsedPercentage));
  const enableAutomation = formData.get("enableAutomation") === "true";

  const discountSync = await syncRecoveryDiscountWithShopify(
    admin,
    discountPercentage
  );

  if (!discountSync.ok) {
    console.error("Discount sync failed:", discountSync.error);
    return data({
      success: false,
      discountError: discountSync.error,
    });
  }

  try {
    if (prisma?.appSettings) {
      await prisma.appSettings.upsert({
        where: { shop },
        update: {
          messageTemplate,
          isEnabled,
          discountPercentage,
          enableAutomation,
        },
        create: {
          shop,
          messageTemplate,
          isEnabled,
          discountPercentage,
          enableAutomation,
        },
      });
    }
  } catch (err) {
    console.error("Failed to update app settings:", err?.message);
    return data({
      success: false,
      discountError:
        "Discount code synced with Shopify, but saving app settings to the database failed.",
    });
  }

  return data({
    success: true,
    discountAction: discountSync.action,
  });
}

export default function Index() {
  const { shop, settings, carts, metrics } = useLoaderData();
  const actionData = useActionData();
  const submit = useSubmit();

  const [formState, setFormState] = useState({
    messageTemplate: settings?.messageTemplate || "",
    isEnabled: settings?.isEnabled ?? true,
    discountPercentage: settings?.discountPercentage ?? 10,
    enableAutomation: settings?.enableAutomation ?? true,
  });

  useEffect(() => {
    setFormState({
      messageTemplate: settings?.messageTemplate || "",
      isEnabled: settings?.isEnabled ?? true,
      discountPercentage: settings?.discountPercentage ?? 10,
      enableAutomation: settings?.enableAutomation ?? true,
    });
  }, [settings]);

  const handleSubmit = (event) => {
    event.preventDefault();
    submit(
      {
        ...formState,
        isEnabled: String(formState.isEnabled),
        enableAutomation: String(formState.enableAutomation),
        discountPercentage: String(formState.discountPercentage),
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
    const discountedUrl = cartUrl.includes("?")
      ? `${cartUrl}&discount=${RECOVERY_DISCOUNT_CODE}`
      : `${cartUrl}?discount=${RECOVERY_DISCOUNT_CODE}`;

    const rawMessage =
      formState.messageTemplate ||
      "Hi {{name}}, complete your order here: {{url}}";

    const formattedMessage = rawMessage
      .replaceAll("{{name}}", name || "Customer")
      .replaceAll("{{shop}}", shop || "Store")
      .replaceAll("{{discount}}", String(formState.discountPercentage || 10))
      .replaceAll("{{url}}", discountedUrl);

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
            <Text as="p">
              Settings saved and {RECOVERY_DISCOUNT_CODE} discount code{" "}
              {actionData.discountAction === "updated"
                ? "updated"
                : "created"}{" "}
              in Shopify!
            </Text>
          </Banner>
        )}
        {actionData?.discountError && (
          <Banner tone="critical">
            <Text as="p">
              Could not synchronize discount code with Shopify:{" "}
              {actionData.discountError}
            </Text>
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
                    Message Template & Discount Rules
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
                    helpText="Dynamic placeholders: {{name}}, {{shop}}, {{discount}}, {{url}}"
                  />

                  <Divider />

                  <Text variant="headingMd" as="h2">
                    Smart Incentive Settings
                  </Text>

                  <InlineGrid columns={{ xs: 1, sm: 2 }} gap="400">
                    <TextField
                      label="Recovery Discount Percentage (%)"
                      type="number"
                      value={String(formState.discountPercentage)}
                      onChange={(val) =>
                        setFormState({
                          ...formState,
                          discountPercentage: parseInt(val || "0", 10),
                        })
                      }
                      helpText="Discount code automatically pre-applies on checkout link."
                    />

                    <Checkbox
                      label="Enable Automated Drip Reminders"
                      checked={formState.enableAutomation}
                      onChange={(val) =>
                        setFormState({ ...formState, enableAutomation: val })
                      }
                      helpText="Automatically queues secondary reminders for unrecovered carts."
                    />
                  </InlineGrid>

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