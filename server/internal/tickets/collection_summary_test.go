package tickets

import (
	"strings"
	"testing"
	"time"
)

func TestCollectionSummaryExtractsDedicatedFields(t *testing.T) {
	now := time.Date(2026, 12, 28, 10, 0, 0, 0, time.Local)
	summary := strings.Join([]string{
		"\u6807\u9898\uff1a\u751f\u4ea7\u73af\u5883\u300c\u7528\u6237\u7ba1\u7406\u300d\u9875\u9762\u8fd4\u56de 404",
		"\u6240\u5c5e\u7cfb\u7edf\uff1aTVC-IC",
		"\u6838\u5fc3\u8bc9\u6c42\uff1a\u5728\u751f\u4ea7\u73af\u5883\u4e2d\u9875\u9762\u8fd4\u56de 404",
		"\u671f\u671b\u8fbe\u6210\u6548\u679c\uff1a\u4fee\u590d\u540e\u9875\u9762\u53ef\u6b63\u5e38\u6253\u5f00",
		"\u4f18\u5148\u7ea7\uff1a\u9ad8",
		"\u8865\u5145\u5907\u6ce8\uff1a\u671f\u671b\u4e0a\u7ebf\u65f6\u95f4\uff1a\u4eca\u5929\u5185\uff082026-12-28\uff09\uff1b\u5f53\u524d\u6545\u969c\u4ecd\u5728\u6301\u7eed",
	}, "\n")

	if got := collectionTitleFromAgentSummary(summary); got != "\u751f\u4ea7\u73af\u5883\u300c\u7528\u6237\u7ba1\u7406\u300d\u9875\u9762\u8fd4\u56de 404" {
		t.Fatalf("title = %q", got)
	}
	if got := collectionPriorityFromSummary(summary); got != "p1" {
		t.Fatalf("priority = %q, want p1", got)
	}
	if got := collectionExpectedLaunchDate(summary, now); got != "2026-12-28" {
		t.Fatalf("expected launch date = %q", got)
	}
	if got := collectionTypeFromSummary(summary); got != "bug" {
		t.Fatalf("type = %q, want bug", got)
	}
	if got := collectionSystemFromSummary(summary); got != "TVC-IC" {
		t.Fatalf("system = %q, want TVC-IC", got)
	}
	description := collectionDescriptionFromSummary(summary)
	for _, unwanted := range []string{"\u6807\u9898", "\u6240\u5c5e\u7cfb\u7edf", "\u4f18\u5148\u7ea7", "\u671f\u671b\u4e0a\u7ebf\u65f6\u95f4", "2026-12-28"} {
		if strings.Contains(description, unwanted) {
			t.Fatalf("description contains dedicated field %q: %q", unwanted, description)
		}
	}
	if !strings.Contains(description, "\u6838\u5fc3\u8bc9\u6c42") || !strings.Contains(description, "\u5f53\u524d\u6545\u969c\u4ecd\u5728\u6301\u7eed") {
		t.Fatalf("description lost requirement details: %q", description)
	}
}

func TestCollectionSummaryTypeInference(t *testing.T) {
	tests := []struct {
		name    string
		summary string
		want    string
		source  string
	}{
		{name: "improvement", summary: "\u4f18\u5316\u641c\u7d22\u4f53\u9a8c", want: "improvement", source: "business"},
		{name: "research", summary: "\u8c03\u7814\u65b9\u6848\u53ef\u884c\u6027", want: "research", source: "product"},
		{name: "technical debt", summary: "\u91cd\u6784\u65e7\u6a21\u5757\u5e76\u6e05\u7406\u6280\u672f\u503a", want: "tech_debt", source: "developer"},
		{name: "task", summary: "\u914d\u7f6e\u540c\u6b65\u4efb\u52a1", want: "task", source: "product"},
		{name: "feature", summary: "\u65b0\u589e\u5bfc\u51fa\u529f\u80fd", want: "feature", source: "business"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := collectionTypeFromSummary(tt.summary)
			if got != tt.want {
				t.Fatalf("type = %q, want %q", got, tt.want)
			}
			if source := collectionSourceForType(got); source != tt.source {
				t.Fatalf("source = %q, want %q", source, tt.source)
			}
		})
	}
}

func TestCollectionAttachmentMarkupDeduplicatesImageURLs(t *testing.T) {
	messages := []CollectionMessage{
		{Body: "<img src=\"/api/tickets/v1/attachments/7ab7a28e-10e9-4037-90e3-ae852f641869/content\" alt=\"image.png\" />"},
		{Body: "![image](/api/tickets/v1/attachments/7ab7a28e-10e9-4037-90e3-ae852f641869/content)"},
	}
	if got := collectionAttachmentIDs(messages); len(got) != 1 || got[0] != "7ab7a28e-10e9-4037-90e3-ae852f641869" {
		t.Fatalf("attachment IDs = %#v", got)
	}
	if got := collectionAttachmentMarkup(messages); !strings.Contains(got, "7ab7a28e-10e9-4037-90e3-ae852f641869") {
		t.Fatalf("attachment markup = %q", got)
	}
}
