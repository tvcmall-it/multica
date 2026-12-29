package tickets

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	collectionISODatePattern       = regexp.MustCompile("(20\\d{2})-(\\d{1,2})-(\\d{1,2})")
	collectionChineseDatePattern   = regexp.MustCompile("(20\\d{2})\u5e74(\\d{1,2})\u6708(\\d{1,2})\u65e5")
	collectionRelativeDaysPattern  = regexp.MustCompile("(\\d+)\\s*\u5929\u5185")
	collectionAttachmentURLPattern = regexp.MustCompile("/api/tickets/v1/attachments/([0-9a-fA-F-]{36})/content")
)

func collectionNormalizeDate(year, month, day int) (string, bool) {
	date := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	if date.Year() != year || int(date.Month()) != month || date.Day() != day {
		return "", false
	}
	return date.Format("2006-01-02"), true
}

func collectionDateFromLine(line string, now time.Time) string {
	for _, match := range collectionISODatePattern.FindAllStringSubmatch(line, -1) {
		year, yearErr := strconv.Atoi(match[1])
		month, monthErr := strconv.Atoi(match[2])
		day, dayErr := strconv.Atoi(match[3])
		if yearErr == nil && monthErr == nil && dayErr == nil {
			if value, ok := collectionNormalizeDate(year, month, day); ok {
				return value
			}
		}
	}
	for _, match := range collectionChineseDatePattern.FindAllStringSubmatch(line, -1) {
		year, yearErr := strconv.Atoi(match[1])
		month, monthErr := strconv.Atoi(match[2])
		day, dayErr := strconv.Atoi(match[3])
		if yearErr == nil && monthErr == nil && dayErr == nil {
			if value, ok := collectionNormalizeDate(year, month, day); ok {
				return value
			}
		}
	}

	lower := strings.ToLower(line)
	switch {
	case strings.Contains(lower, "\u4eca\u5929") || strings.Contains(lower, "\u4eca\u65e5") || strings.Contains(lower, "today"):
		return now.Format("2006-01-02")
	case strings.Contains(lower, "\u540e\u5929") || strings.Contains(lower, "the day after tomorrow"):
		return now.AddDate(0, 0, 2).Format("2006-01-02")
	case strings.Contains(lower, "\u660e\u5929") || strings.Contains(lower, "tomorrow"):
		return now.AddDate(0, 0, 1).Format("2006-01-02")
	}
	if match := collectionRelativeDaysPattern.FindStringSubmatch(lower); len(match) == 2 {
		if days, err := strconv.Atoi(match[1]); err == nil {
			return now.AddDate(0, 0, days).Format("2006-01-02")
		}
	}
	return ""
}

func collectionExpectedLaunchDate(summary string, now time.Time) string {
	labels := []string{
		"\u671f\u671b\u4e0a\u7ebf\u65f6\u95f4", "\u9884\u8ba1\u4e0a\u7ebf\u65f6\u95f4",
		"expected launch", "launch date",
	}
	for _, raw := range strings.Split(summary, "\n") {
		line := strings.TrimSpace(raw)
		lower := strings.ToLower(line)
		for _, label := range labels {
			if strings.Contains(lower, strings.ToLower(label)) {
				if value := collectionDateFromLine(line, now); value != "" {
					return value
				}
			}
		}
	}
	return ""
}

// collectionSystemFromSummary extracts the system/project label that the
// collector asks for in its confirmed summary. It stays optional for legacy
// summaries, while a present label is used to resolve the product owner before
// the ticket is committed.
func collectionSystemFromSummary(summary string) string {
	labels := []string{
		"\u6240\u5c5e\u7cfb\u7edf", "\u7cfb\u7edf", "system name", "system_name", "system",
	}
	for _, raw := range strings.Split(summary, "\n") {
		line := strings.TrimSpace(strings.TrimLeft(raw, "#>*-\u2022 \t"))
		lower := strings.ToLower(line)
		for _, label := range labels {
			prefix := strings.ToLower(label)
			if !strings.HasPrefix(lower, prefix) {
				continue
			}
			value := strings.TrimSpace(line[len(label):])
			value = strings.TrimLeft(value, ":\uFF1A= \t")
			if value != "" {
				return truncateText(cleanCollectionSummaryValue(value), 160)
			}
		}
	}
	return ""
}

func collectionSummaryHasPrefix(line string, prefixes ...string) bool {
	line = strings.TrimSpace(strings.TrimLeft(line, "#>*-\u2022 \t"))
	lower := strings.ToLower(line)
	for _, prefix := range prefixes {
		if strings.HasPrefix(lower, strings.ToLower(prefix)) {
			return true
		}
	}
	return false
}

func collectionSummaryLabelOnly(line string, labels ...string) bool {
	trimmed := strings.TrimSpace(strings.TrimRight(line, " \t:："))
	for _, label := range labels {
		if strings.EqualFold(trimmed, label) {
			return true
		}
	}
	return false
}

func collectionStripExpectedLaunchSegment(line string) string {
	labels := []string{
		"\u671f\u671b\u4e0a\u7ebf\u65f6\u95f4", "\u9884\u8ba1\u4e0a\u7ebf\u65f6\u95f4",
		"expected launch", "launch date",
	}
	lower := strings.ToLower(line)
	for _, label := range labels {
		index := strings.Index(lower, strings.ToLower(label))
		if index < 0 {
			continue
		}
		prefix := strings.TrimSpace(strings.TrimRight(line[:index], " \t:："))
		remainder := line[index+len(label):]
		cut := -1
		separatorLength := 0
		for _, separator := range []string{"；", ";", "，", ","} {
			if separatorIndex := strings.Index(remainder, separator); separatorIndex >= 0 &&
				(cut < 0 || separatorIndex < cut) {
				cut = separatorIndex
				separatorLength = len(separator)
			}
		}
		if cut >= 0 {
			remainder = strings.TrimSpace(remainder[cut+separatorLength:])
		} else {
			remainder = ""
		}
		if prefix == "" {
			return remainder
		}
		if remainder == "" {
			return prefix
		}
		return prefix + " " + remainder
	}
	return line
}

func collectionDescriptionFromSummary(summary string) string {
	cleaned := make([]string, 0, strings.Count(summary, "\n")+1)
	for _, raw := range strings.Split(stripCollectionConfirmMarker(summary), "\n") {
		line := strings.TrimSpace(raw)
		if line == "" {
			if len(cleaned) > 0 {
				cleaned = append(cleaned, "")
			}
			continue
		}
		if collectionSummaryHasPrefix(line,
			"\u6807\u9898\uff1a", "\u6807\u9898:", "title:", "title\uff1a",
			"\u6240\u5c5e\u7cfb\u7edf\uff1a", "\u6240\u5c5e\u7cfb\u7edf:", "system name:", "system_name:", "system:",
			"\u4f18\u5148\u7ea7\uff1a", "\u4f18\u5148\u7ea7:", "priority:", "priority\uff1a",
			"\u7c7b\u578b\uff1a", "\u7c7b\u578b:", "type:", "type\uff1a",
		) {
			continue
		}
		lower := strings.ToLower(line)
		if strings.Contains(lower, "\u671f\u671b\u4e0a\u7ebf\u65f6\u95f4") ||
			strings.Contains(lower, "\u9884\u8ba1\u4e0a\u7ebf\u65f6\u95f4") ||
			strings.Contains(lower, "expected launch") ||
			strings.Contains(lower, "launch date") {
			line = collectionStripExpectedLaunchSegment(line)
			if line == "" || collectionSummaryLabelOnly(line, "\u8865\u5145\u5907\u6ce8", "\u8865\u5145\u5907\u6ce8\uff1a", "\u8865\u5145\u5907\u6ce8:") {
				continue
			}
		}
		cleaned = append(cleaned, line)
	}
	result := strings.TrimSpace(strings.Join(cleaned, "\n"))
	if result == "" {
		return strings.TrimSpace(stripCollectionConfirmMarker(summary))
	}
	return result
}

func collectionSourceForType(ticketType string) string {
	switch ticketType {
	case "tech_debt":
		return "developer"
	case "research", "task":
		return "product"
	default:
		return "business"
	}
}

func collectionAttachmentIDs(messages []CollectionMessage) []string {
	seen := map[string]struct{}{}
	ids := make([]string, 0)
	for _, message := range messages {
		for _, match := range collectionAttachmentURLPattern.FindAllStringSubmatch(message.Body, -1) {
			id := strings.ToLower(match[1])
			if _, exists := seen[id]; exists {
				continue
			}
			seen[id] = struct{}{}
			ids = append(ids, id)
		}
	}
	return ids
}

func collectionAttachmentMarkup(messages []CollectionMessage) string {
	ids := collectionAttachmentIDs(messages)
	if len(ids) == 0 {
		return ""
	}
	markup := make([]string, 0, len(ids))
	for _, id := range ids {
		markup = append(markup, "<img src=\"/api/tickets/v1/attachments/"+id+"/content\" alt=\"ticket attachment\" />")
	}
	return strings.Join(markup, "\n")
}
