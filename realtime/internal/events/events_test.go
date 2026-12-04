package events

import (
	"strings"
	"testing"
)

func TestValidCommand(t *testing.T) {
	ok := []Command{
		{ID: "w1", Type: "WARN", Message: "x"},
		{ID: "c1", Type: "CLIP", ViolationType: "PROHIBITED_DEVICE", ViolationAt: 1},
		{ID: "l1", Type: "AI_LOCK", Source: "camera", Labels: []string{"cell phone", "book"}},
		{ID: "u1", Type: "AI_UNLOCK", Source: "phone"},
	}
	for _, c := range ok {
		if !ValidCommand(c) {
			t.Errorf("%+v must be accepted", c)
		}
	}
	many := make([]string, 11)
	for i := range many {
		many[i] = "book"
	}
	bad := []Command{
		{ID: "", Type: "WARN"},
		{ID: "x", Type: "NOPE"},
		{ID: "l", Type: "AI_LOCK", Source: "camera"},
		{ID: "l", Type: "AI_LOCK", Source: "screen", Labels: []string{"book"}},
		{ID: "u", Type: "AI_UNLOCK"},
		{ID: "l", Type: "AI_LOCK", Source: "camera", Labels: many},
		{ID: "l", Type: "AI_LOCK", Source: "camera", Labels: []string{strings.Repeat("a", 41)}},
		{ID: "l", Type: "AI_LOCK", Source: "camera", Labels: []string{""}},
		{ID: "w", Type: "WARN", Labels: []string{"book"}},
	}
	for _, c := range bad {
		if ValidCommand(c) {
			t.Errorf("%+v must be refused", c)
		}
	}
	if HubCommandTypes["AI_LOCK"] || HubCommandTypes["AI_UNLOCK"] {
		t.Error("only the core may lock a paper")
	}
}
