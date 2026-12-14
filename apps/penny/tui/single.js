// The base launcher uses the host session for ordinary Single conversations.
import { registerSingleHistory } from "../history.js";

export default function single(pi) {
	registerSingleHistory(pi);
}
