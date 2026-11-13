import axios from "axios";

const api = axios.create({
  // baseURL: "https://morisikaproject-3.onrender.com/api" || "http://localhost:4000/api",
  baseURL:"http://localhost:4000/api",
  withCredentials: true, // send cookies
});

export default api;
