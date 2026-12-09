package httpapi

import (
	"net/http"

	"daybook/api/internal/envelope"
)

type placeBody struct {
	Place *string `json:"place"`
}

func readPlace(response http.ResponseWriter, request *http.Request) (*string, bool) {
	object, requestError := readJSONObject(request, maxBodyBytes)
	if requestError != nil {
		writeError(response, *requestError)
		return nil, false
	}
	_, present := object["place"]
	place, valid := envelope.OptionalField(object, "place", envelope.MaxPlaceBytes)
	if !present || !valid || len(object) != 1 {
		writeError(response, apiError{Status: http.StatusBadRequest, Code: "invalid_place", Message: "Send one encrypted place, or null to remove it."})
		return nil, false
	}
	return place, true
}
