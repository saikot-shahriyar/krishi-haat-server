# KrishiHaat Server

Backend API for **KrishiHaat**, a farm-to-home harvest pre-order platform that connects buyers with agricultural producers.

## Technologies

- Node.js
- Express.js
- MongoDB & Mongoose
- BetterAuth
- JWT Authentication & Role-Based Authorization
- SSLCommerz (Sandbox)
- Google Gemini API

## Key Features

- Authentication and role-based access control for Users, Operators, and Admins.
- Crop management and operator verification.
- Harvest batch creation and management.
- Order processing and server-side price calculation.
- SSLCommerz sandbox payment integration.
- Secure payment validation and atomic stock updates to prevent overselling.
- AI-powered Harvest Assistant using Google Gemini.
- Dashboard statistics and analytics using MongoDB aggregation.

## Project Structure

The backend follows a modular architecture:

- `auth` – Authentication and authorization
- `user` – User profiles and management
- `crop` – Crop management
- `batch` – Harvest batch management
- `order` – Order processing
- `payment` – Payment integration
- `ai` – AI assistant

Each module organizes its routes, controllers, services, and models.

## Environment Configuration

Create a `.env` file in the server root directory and configure the required environment variables using `.env.example` as a reference.

**Never commit `.env` files or expose API keys and credentials.**

## Related Links
- **Client Repository:** [https://github.com/saikot-shahriyar/krishi-haat-client](https://github.com/saikot-shahriyar/krishi-haat-client)
