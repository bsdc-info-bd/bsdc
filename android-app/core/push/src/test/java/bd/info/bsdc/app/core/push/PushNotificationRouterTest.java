package bd.info.bsdc.app.core.push;

import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public final class PushNotificationRouterTest {

    @Test
    public void routesNotificationKindsToFiveExpectedAndroidChannels() {
        assertEquals(
            PushNotificationRouter.CHANNEL_MESSENGER,
            PushNotificationRouter.resolveChannelId("message", "/messages/c1", null)
        );
        for (String kind : new String[]{"message", "group_message", "reaction_message", "read_receipt"}) {
            assertEquals(
                PushNotificationRouter.CHANNEL_MESSENGER,
                PushNotificationRouter.resolveChannelId(kind, "/notifications", null)
            );
        }
        assertEquals(
            PushNotificationRouter.CHANNEL_SOCIAL,
            PushNotificationRouter.resolveChannelId("comment", "/p/slug-1", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_SOCIAL,
            PushNotificationRouter.resolveChannelId("project_star", "/projects/demo", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_SOCIAL,
            PushNotificationRouter.resolveChannelId("poll_vote", "/p/slug-1", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_SOCIAL,
            PushNotificationRouter.resolveChannelId("comment_reaction", "/p/slug-1", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_SOCIAL,
            PushNotificationRouter.resolveChannelId("answer_accepted", "/p/slug-1", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_ORDERS,
            PushNotificationRouter.resolveChannelId("order", "/orders/123", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_ORDERS,
            PushNotificationRouter.resolveChannelId("review", "/shop", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_VERIFY_ALERTS,
            PushNotificationRouter.resolveChannelId("certificate", "/verify", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_VERIFY_ALERTS,
            PushNotificationRouter.resolveChannelId("gig_proposal", "/freelance", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_VERIFY_ALERTS,
            PushNotificationRouter.resolveChannelId("gig_proposal_decision", "/freelance/api-redesign", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_VERIFY_ALERTS,
            PushNotificationRouter.resolveChannelId("bsdc-gig_proposal-abc", "", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_VERIFY_ALERTS,
            PushNotificationRouter.resolveChannelId("application_decision", "/jobs/senior-dev", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_VERIFY_ALERTS,
            PushNotificationRouter.resolveChannelId("unknown", "/gigs", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_GENERAL,
            PushNotificationRouter.resolveChannelId("bsdc-summary", "/notifications", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_GENERAL,
            PushNotificationRouter.resolveChannelId("notice_reminder", "/streak", null)
        );
        assertEquals(
            PushNotificationRouter.CHANNEL_ORDERS,
            PushNotificationRouter.resolveChannelId("unknown", "/", "bsdc_orders")
        );
    }

    @Test
    public void blocksExternalPhishingPathsAndExtractsConversationUuid() {
        assertEquals(
            "/notifications",
            PushNotificationRouter.sanitizeRelativePath(Map.of("url", "https://evil.example/steal"))
        );
        assertEquals(
            "/notifications",
            PushNotificationRouter.sanitizeRelativePath(Map.of("url", "//evil.example/steal"))
        );
        assertEquals(
            "/p/hello-bsdc",
            PushNotificationRouter.sanitizeRelativePath(Map.of("path", "/p/hello-bsdc"))
        );
        for (String hostile : new String[] {
            "/../admin", "/%2e%2e/admin", "/%252e%252e/admin",
            "/p/../admin", "/p/foo%2Fbar", "/p/foo%252Fbar",
            "/p/foo%3Fbar", "/p/foo%20bar", "/\\evil.example"
        }) {
            assertEquals(
                "hostile path must fall back: " + hostile,
                "/notifications",
                PushNotificationRouter.sanitizeRelativePath(Map.of("deep_link", hostile))
            );
        }
        assertEquals(
            "/streak?source=reminder",
            PushNotificationRouter.sanitizeRelativePath(Map.of("deep_link", "/streak?source=reminder"))
        );
        assertEquals(
            "/mini-ai",
            PushNotificationRouter.sanitizeRelativePath(Map.of("url", "/mini-ai"))
        );
        for (String hostile : new String[] {
            "/../admin", "/%2e%2e/admin", "/%252e%252e/admin",
            "/streak/../admin", "/p/foo%2Fbar", "/p/foo%252Fbar",
            "/p/foo%3Fbar", "/p/foo%20bar", "/\\evil.example"
        }) {
            assertEquals(
                "hostile path must fall back: " + hostile,
                "/notifications",
                PushNotificationRouter.sanitizeRelativePath(Map.of("deep_link", hostile))
            );
        }
        assertEquals(
            "11111111-2222-3333-4444-555555555555",
            PushNotificationRouter.extractConversationId("/messages/11111111-2222-3333-4444-555555555555", null)
        );
        assertNull(PushNotificationRouter.extractConversationId("/p/not-a-chat", null));
        assertEquals(
            "11111111-2222-3333-4444-555555555555",
            PushNotificationRouter.extractConversationId(null, "11111111-2222-3333-4444-555555555555")
        );
        assertEquals(
            "11111111-2222-3333-4444-555555555555",
            PushNotificationRouter.extractConversationId(
                "/notifications", "11111111-2222-3333-4444-555555555555"
            )
        );
        assertNull(PushNotificationRouter.extractConversationId(
            "/messages/22222222-2222-3333-4444-555555555555",
            "11111111-2222-3333-4444-555555555555"
        ));
        assertNull(PushNotificationRouter.extractConversationId(
            "/p/not-a-chat", "11111111-2222-3333-4444-555555555555"
        ));
        assertEquals(
            "conv-42",
            PushNotificationRouter.extractConversationId(null, "conv-42")
        );
        assertEquals(
            "conv-42",
            PushNotificationRouter.extractConversationId("/notifications", "conv-42")
        );
        assertNull(PushNotificationRouter.extractConversationId(
            "/p/not-a-chat", "conv-42"
        ));
        assertNull(PushNotificationRouter.extractConversationId(
            "/messages/11111111-2222-3333-4444-555555555555/other", null
        ));
        assertTrue(PushNotificationRouter.hasConversationConflict(
            "/messages/22222222-2222-3333-4444-555555555555",
            "11111111-2222-3333-4444-555555555555"
        ));
        assertTrue(PushNotificationRouter.hasConversationConflict(
            "/p/not-a-chat", "conv-42"
        ));
        assertFalse(PushNotificationRouter.hasConversationConflict(
            "/notifications", "conv-42"
        ));
        assertNull(PushNotificationRouter.extractConversationId(null, "../other"));
        assertTrue(PushNotificationRouter.stableNotificationId("tag", "ch", null) >= 1000);
    }

    @Test
    public void rawDestinationCannotLaunderAConflictThroughFallback() {
        Map<String, String> hostile = Map.of(
            "deep_link", "https://evil.example/notifications",
            "conversation_id", "conv-42"
        );
        assertEquals("https://evil.example/notifications", PushNotificationRouter.rawDestination(hostile));
        assertTrue(PushNotificationRouter.hasConversationConflict(
            PushNotificationRouter.rawDestination(hostile),
            PushNotificationRouter.explicitConversationId(hostile)
        ));
        assertEquals(
            "conv-42",
            PushNotificationRouter.explicitConversationId(Map.of("kind", "message", "id", "conv-42"))
        );
        assertEquals(
            "",
            PushNotificationRouter.explicitConversationId(Map.of("kind", "post", "id", "post-1"))
        );
        assertTrue(PushNotificationRouter.hasMessengerDestinationConflict(hostile));
        assertTrue(PushNotificationRouter.hasMessengerDestinationConflict(Map.of(
            "kind", "message",
            "deep_link", "/notifications",
            "url", "/messages/conv-42"
        )));
        assertTrue(PushNotificationRouter.hasMessengerDestinationConflict(Map.of(
            "kind", "message",
            "deep_link", "https://evil.example/steal",
            "url", "/messages/conv-42"
        )));
        assertFalse(PushNotificationRouter.hasMessengerDestinationConflict(Map.of(
            "kind", "message",
            "deep_link", "/notifications",
            "url", "/messages/conv-42",
            "conversation_id", "conv-42"
        )));
        assertFalse(PushNotificationRouter.hasMessengerDestinationConflict(Map.of(
            "kind", "message",
            "deep_link", "/messages/conv-42",
            "url", "/messages/conv-42"
        )));
    }

    @Test
    public void metadataAndInboxAliasesUseTheSameConversationPolicy() {
        assertEquals(
            "conv-42",
            PushNotificationRouter.explicitConversationId(Map.of(
                "metadata_json", "{\"conversation_id\":\"conv-42\"}"
            ))
        );
        assertEquals(
            "conv-42",
            PushNotificationRouter.extractConversationId("/messages", "conv-42")
        );
        assertEquals(
            "conv-42",
            PushNotificationRouter.extractConversationId(
                "/notifications?next=/messages/conv-41", "conv-42"
            )
        );
        assertFalse(PushNotificationRouter.hasConversationConflict("/messages", "conv-42"));
        assertFalse(PushNotificationRouter.hasMessengerDestinationConflict(Map.of(
            "url", "/notifications?next=/messages/conv-41"
        )));
        assertTrue(PushNotificationRouter.hasMessengerDestinationConflict(Map.of(
            "type", "message", "deep_link", "/notifications",
            "metadata_json", "{\"conversation_id\":\"conv-41\",\"conversation_id\":\"conv-42\"}"
        )));
        assertTrue(PushNotificationRouter.hasMessengerDestinationConflict(Map.of(
            "type", "message", "id", "conv-41",
            "metadata_json", "{\"conversation_id\":\"conv-42\"}"
        )));
        assertFalse(PushNotificationRouter.hasMessengerDestinationConflict(Map.of(
            "type", "message", "deep_link", "/messages",
            "conversation_id", "conv-42"
        )));
    }

    @Test
    public void readsTheFlatDataOnlySchemaWithLegacyAliases() {
        Map<String, String> flat = Map.of(
            "type", "order",
            "worker_source", "push-worker",
            "title", "New order",
            "body", "BSDC-1001",
            "deep_link", "/vendor/console?tab=orders&alarm=new",
            "channel_id", "bsdc_orders",
            "collapse_key", "n-order-1",
            "timestamp", "1765756800000",
            "metadata_json", "{\"kind\":\"order\",\"tag\":\"bsdc-order-n-order-1\"}"
        );
        assertEquals("order", PushNotificationRouter.kindOf(flat));
        assertEquals("New order", PushNotificationRouter.titleOf(flat));
        assertEquals("BSDC-1001", PushNotificationRouter.bodyOf(flat));
        assertEquals("/vendor/console?tab=orders&alarm=new",
            PushNotificationRouter.sanitizeRelativePath(flat));
        assertEquals("bsdc_orders",
            PushNotificationRouter.resolveChannelId(
                PushNotificationRouter.kindOf(flat),
                PushNotificationRouter.sanitizeRelativePath(flat),
                flat.get("channel_id")
            )
        );
        assertEquals("n-order-1", PushNotificationRouter.collapseKeyOf(flat));
        assertEquals("bsdc-order-n-order-1",
            PushNotificationRouter.metadataField(flat, "tag"));

        // The legacy keys still route when the flat ones are absent.
        Map<String, String> legacy = Map.of(
            "url", "/messages/c1",
            "kind", "message",
            "tag", "bsdc-message-c1"
        );
        assertEquals("message", PushNotificationRouter.kindOf(legacy));
        assertEquals("/messages/c1", PushNotificationRouter.sanitizeRelativePath(legacy));
        assertEquals("bsdc-message-c1", PushNotificationRouter.collapseKeyOf(legacy));
        // Malformed metadata is ignored, never thrown.
        Map<String, String> broken = Map.of("type", "order", "metadata_json", "{bad");
        assertEquals("order", PushNotificationRouter.kindOf(broken));
        assertEquals("", PushNotificationRouter.metadataField(broken, "tag"));
    }

    @Test
    public void detectsVendorOrderLoopAlarmFromPayloadOrQueryString() {
        assertTrue(PushNotificationRouter.isOrderAlarm("order_loop", "/vendor/console"));
        assertTrue(PushNotificationRouter.isOrderAlarm(null, "/vendor/console?tab=orders&alarm=new"));
        assertTrue(PushNotificationRouter.isOrderAlarm("", "/vendor/console?alarm=new#top"));
        assertFalse(PushNotificationRouter.isOrderAlarm(null, "/marketplace/orders"));
        assertFalse(PushNotificationRouter.isOrderAlarm("order_stop", "/vendor/console"));
    }
}
