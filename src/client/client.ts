import axios from "axios";
import { wrapper } from "axios-cookiejar-support";
import { CookieJar } from "tough-cookie";

export const jar = new CookieJar();

export const client = wrapper(
  axios.create({
    jar,
    withCredentials: true,
    maxRedirects: 5,
    timeout: 120000,
  }),
);
