package comment

import (
	"ecoku-server/model"
	"encoding/json"
	"net/http"
	"strconv"
	"testing"
)

func decodeList(t *testing.T, body []byte) commentListEnvelope {
	t.Helper()
	var envelope commentListEnvelope
	if err := json.Unmarshal(body, &envelope); err != nil {
		t.Fatal(err)
	}
	return envelope
}

func listHasID(envelope commentListEnvelope, id uint) bool {
	for _, item := range envelope.Data.Data {
		if value, ok := item["id"].(float64); ok && uint(value) == id {
			return true
		}
	}
	return false
}

func TestPublicListAroundReturnsThePageHoldingTheThread(t *testing.T) {
	// The cached router also proves that around is part of the cache key: a
	// second request with another id must not reuse the first page.
	router := setupCachedCommentTest(t)
	roots := seedSiblings(t, nil, 5, "root")
	child := createComment(t, model.Comment{SiteID: "site-a", Mark: "/post", ParentID: &roots[1].ID, Username: "Guest", Content: "child"})
	grandchild := createComment(t, model.Comment{SiteID: "site-a", Mark: "/post", ParentID: &child.ID, Username: "Guest", Content: "grandchild"})
	elsewhere := createComment(t, model.Comment{SiteID: "site-a", Mark: "/other", Username: "Guest", Content: "other page"})
	id := func(value uint) string { return strconv.FormatUint(uint64(value), 10) }

	for _, tc := range []struct {
		name  string
		query string
		page  int
		found uint
	}{
		{"oldest grandchild", "&pageSize=2&sort=oldest&around=" + id(grandchild.ID), 1, grandchild.ID},
		{"oldest last root", "&pageSize=2&sort=oldest&around=" + id(roots[4].ID), 3, roots[4].ID},
		{"newest grandchild", "&pageSize=2&sort=newest&around=" + id(grandchild.ID), 2, grandchild.ID},
		{"site default sort", "&pageSize=2&around=" + id(roots[0].ID), 3, roots[0].ID},
		{"unknown id", "&pageSize=2&sort=oldest&around=999999", 1, roots[0].ID},
		{"other page key", "&pageSize=2&sort=oldest&around=" + id(elsewhere.ID), 1, roots[0].ID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := listRequest(router, tc.query)
			if got.Code != http.StatusOK {
				t.Fatalf("status=%d %s", got.Code, got.Body.String())
			}
			envelope := decodeList(t, got.Body.Bytes())
			if envelope.Data.Page != tc.page || !listHasID(envelope, tc.found) {
				t.Fatalf("page=%d want %d, contains %d=%v", envelope.Data.Page, tc.page, tc.found, listHasID(envelope, tc.found))
			}
			if envelope.Data.Total != 5 || envelope.Data.CommentTotal != 7 {
				t.Fatalf("totals changed: %+v", envelope.Data)
			}
		})
	}
}

func TestPublicListAroundRejectsMixedOrInvalidQueries(t *testing.T) {
	router := setupCommentTest(t)
	seedSiblings(t, nil, 1, "root")
	for _, query := range []string{"&around=", "&around=0", "&around=-1", "&around=abc", "&around=9223372036854775808",
		"&around=1&around=2", "&around=1&page=1", "&around=1&page=", "&around=1&parentId=0", "&around=1&parentId=0&afterId=1"} {
		if got := listRequest(router, query); got.Code != http.StatusBadRequest {
			t.Fatalf("%s status=%d", query, got.Code)
		}
	}
}
