// server.js - Backend API avec Express.js et MySQL
const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs').promises;
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static('uploads'));

// Configuration de MySQL
const dbConfig = {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'username',
    password: process.env.DB_PASSWORD || 'your_password',
    database: process.env.DB_NAME || 'educode_db',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
};

// Pool de connexions MySQL
const pool = mysql.createPool(dbConfig);

// Configuration Multer pour l'upload de fichiers
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, 'uploads/courses/');
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname));
    }
});

const upload = multer({ 
    storage: storage,
    fileFilter: function (req, file, cb) {
        if (file.mimetype === 'application/pdf') {
            cb(null, true);
        } else {
            cb(new Error('Seuls les fichiers PDF sont autorisés!'), false);
        }
    },
    limits: {
        fileSize: 10 * 1024 * 1024 // 10MB max
    }
});

// Initialisation de la base de données
async function initDatabase() {
    try {
        const connection = await pool.getConnection();
        
        // Table des contacts
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS contacts (
                id INT AUTO_INCREMENT PRIMARY KEY,
                prenom VARCHAR(100) NOT NULL,
                nom VARCHAR(100) NOT NULL,
                email VARCHAR(255) NOT NULL,
                domaine ENUM('mathematiques', 'java', 'javascript', 'python', 'general') NOT NULL,
                niveau ENUM('debutant', 'intermediaire', 'avance', 'expert') DEFAULT 'debutant',
                objectif ENUM('reconversion', 'complement', 'passion', 'etudes', 'projet') DEFAULT 'passion',
                message TEXT NOT NULL,
                status ENUM('nouveau', 'en_cours', 'repondu', 'ferme') DEFAULT 'nouveau',
                date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                date_modification TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);

        // Table des catégories de cours
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS categories (
                id INT AUTO_INCREMENT PRIMARY KEY,
                nom VARCHAR(100) NOT NULL UNIQUE,
                description TEXT,
                icone VARCHAR(10) DEFAULT '📚',
                couleur VARCHAR(7) DEFAULT '#45B7D1',
                ordre_affichage INT DEFAULT 0,
                actif BOOLEAN DEFAULT TRUE,
                date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // Table des cours
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS cours (
                id INT AUTO_INCREMENT PRIMARY KEY,
                titre VARCHAR(255) NOT NULL,
                description TEXT,
                categorie_id INT NOT NULL,
                nom_fichier VARCHAR(255) NOT NULL,
                chemin_fichier VARCHAR(500) NOT NULL,
                taille_fichier INT,
                niveau ENUM('debutant', 'intermediaire', 'avance', 'expert') DEFAULT 'debutant',
                duree_estimee INT DEFAULT 0, -- en minutes
                ordre_affichage INT DEFAULT 0,
                actif BOOLEAN DEFAULT TRUE,
                vues INT DEFAULT 0,
                date_creation TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                date_modification TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (categorie_id) REFERENCES categories(id) ON DELETE CASCADE
            )
        `);

        // Table de suivi des progrès utilisateurs (optionnel)
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS progres_utilisateurs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email_utilisateur VARCHAR(255) NOT NULL,
                cours_id INT NOT NULL,
                pourcentage_completion INT DEFAULT 0,
                temps_passe INT DEFAULT 0, -- en minutes
                derniere_consultation TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (cours_id) REFERENCES cours(id) ON DELETE CASCADE,
                UNIQUE KEY unique_user_course (email_utilisateur, cours_id)
            )
        `);

        // Insertion des catégories par défaut
        await connection.execute(`
            INSERT IGNORE INTO categories (nom, description, icone, couleur, ordre_affichage) VALUES
            ('mathematiques', 'Cours de mathématiques : algèbre, géométrie, calcul', '📊', '#667eea', 1),
            ('java', 'Programmation Java orientée objet', '☕', '#f5576c', 2),
            ('javascript', 'Développement web avec JavaScript', '🌐', '#00f2fe', 3),
            ('python', 'Programmation Python pour tous niveaux', '🐍', '#38f9d7', 4)
        `);

        connection.release();
        console.log('✅ Base de données initialisée avec succès');
    } catch (error) {
        console.error('❌ Erreur lors de l\'initialisation de la base de données:', error);
    }
}

// Routes API

// 1. Soumettre un contact
app.post('/api/contacts', async (req, res) => {
    try {
        const { prenom, nom, email, domaine, niveau, objectif, message } = req.body;
        
        // Validation des données
        if (!prenom || !nom || !email || !domaine || !message) {
            return res.status(400).json({ 
                success: false, 
                message: 'Tous les champs obligatoires doivent être remplis' 
            });
        }

        const connection = await pool.getConnection();
        
        const [result] = await connection.execute(
            'INSERT INTO contacts (prenom, nom, email, domaine, niveau, objectif, message) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [prenom, nom, email, domaine, niveau || 'debutant', objectif || 'passion', message]
        );
        
        connection.release();

        // Log pour le propriétaire
        console.log(`📧 Nouveau contact reçu: ${prenom} ${nom} (${email}) - Domaine: ${domaine}`);

        res.json({ 
            success: true, 
            message: 'Votre message a été envoyé avec succès!',
            contact_id: result.insertId
        });
    } catch (error) {
        console.error('Erreur lors de l\'ajout du contact:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Erreur serveur lors de l\'envoi du message' 
        });
    }
});

// 2. Récupérer tous les contacts (pour l'admin)
app.get('/api/admin/contacts', async (req, res) => {
    try {
        const { status, domaine, page = 1, limit = 20 } = req.query;
        const offset = (page - 1) * limit;
        
        let query = 'SELECT * FROM contacts WHERE 1=1';
        let params = [];
        
        if (status) {
            query += ' AND status = ?';
            params.push(status);
        }
        
        if (domaine) {
            query += ' AND domaine = ?';
            params.push(domaine);
        }
        
        query += ' ORDER BY date_creation DESC LIMIT ? OFFSET ?';
        params.push(parseInt(limit), parseInt(offset));
        
        const connection = await pool.getConnection();
        const [contacts] = await connection.execute(query, params);
        
        // Compter le total pour la pagination
        const [countResult] = await connection.execute(
            'SELECT COUNT(*) as total FROM contacts WHERE 1=1' + 
            (status ? ' AND status = ?' : '') + 
            (domaine ? ' AND domaine = ?' : ''),
            params.slice(0, -2)
        );
        
        connection.release();

        res.json({ 
            success: true, 
            contacts,
            pagination: {
                total: countResult[0].total,
                page: parseInt(page),
                limit: parseInt(limit),
                totalPages: Math.ceil(countResult[0].total / limit)
            }
        });
    } catch (error) {
        console.error('Erreur lors de la récupération des contacts:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// 3. Récupérer les catégories de cours
app.get('/api/categories', async (req, res) => {
    try {
        const connection = await pool.getConnection();
        const [categories] = await connection.execute(
            'SELECT * FROM categories WHERE actif = TRUE ORDER BY ordre_affichage, nom'
        );
        connection.release();

        res.json({ success: true, categories });
    } catch (error) {
        console.error('Erreur lors de la récupération des catégories:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// 4. Récupérer les cours par catégorie
app.get('/api/cours/:categorie', async (req, res) => {
    try {
        const { categorie } = req.params;
        const { niveau } = req.query;
        
        const connection = await pool.getConnection();
        
        let query = `
            SELECT c.*, cat.nom as categorie_nom, cat.icone, cat.couleur 
            FROM cours c 
            JOIN categories cat ON c.categorie_id = cat.id 
            WHERE c.actif = TRUE AND cat.nom = ?
        `;
        let params = [categorie];
        
        if (niveau) {
            query += ' AND c.niveau = ?';
            params.push(niveau);
        }
        
        query += ' ORDER BY c.ordre_affichage, c.titre';
        
        const [cours] = await connection.execute(query, params);
        connection.release();

        res.json({ success: true, cours });
    } catch (error) {
        console.error('Erreur lors de la récupération des cours:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// 5. Récupérer tous les cours
app.get('/api/cours', async (req, res) => {
    try {
        const connection = await pool.getConnection();
        const [cours] = await connection.execute(`
            SELECT c.*, cat.nom as categorie_nom, cat.icone, cat.couleur 
            FROM cours c 
            JOIN categories cat ON c.categorie_id = cat.id 
            WHERE c.actif = TRUE 
            ORDER BY cat.ordre_affichage, c.ordre_affichage, c.titre
        `);
        connection.release();

        // Grouper par catégorie
        const coursParCategorie = cours.reduce((acc, course) => {
            if (!acc[course.categorie_nom]) {
                acc[course.categorie_nom] = {
                    nom: course.categorie_nom,
                    icone: course.icone,
                    couleur: course.couleur,
                    cours: []
                };
            }
            acc[course.categorie_nom].cours.push(course);
            return acc;
        }, {});

        res.json({ success: true, categories: Object.values(coursParCategorie) });
    } catch (error) {
        console.error('Erreur lors de la récupération des cours:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// 6. Upload de cours (pour l'admin)
app.post('/api/admin/cours', upload.single('fichier'), async (req, res) => {
    try {
        const { titre, description, categorie_id, niveau, duree_estimee, ordre_affichage } = req.body;
        
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'Aucun fichier fourni' });
        }

        const connection = await pool.getConnection();
        
        const [result] = await connection.execute(
            'INSERT INTO cours (titre, description, categorie_id, nom_fichier, chemin_fichier, taille_fichier, niveau, duree_estimee, ordre_affichage) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [
                titre,
                description,
                categorie_id,
                req.file.originalname,
                req.file.path,
                req.file.size,
                niveau || 'debutant',
                duree_estimee || 0,
                ordre_affichage || 0
            ]
        );
        
        connection.release();

        console.log(`📚 Nouveau cours ajouté: ${titre} (ID: ${result.insertId})`);

        res.json({ 
            success: true, 
            message: 'Cours ajouté avec succès',
            cours_id: result.insertId
        });
    } catch (error) {
        console.error('Erreur lors de l\'ajout du cours:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// 7. Servir les fichiers PDF
app.get('/api/cours/:id/fichier', async (req, res) => {
    try {
        const { id } = req.params;
        
        const connection = await pool.getConnection();
        const [cours] = await connection.execute(
            'SELECT nom_fichier, chemin_fichier FROM cours WHERE id = ? AND actif = TRUE',
            [id]
        );
        
        // Incrémenter le nombre de vues
        await connection.execute(
            'UPDATE cours SET vues = vues + 1 WHERE id = ?',
            [id]
        );
        
        connection.release();

        if (cours.length === 0) {
            return res.status(404).json({ success: false, message: 'Cours non trouvé' });
        }

        const fichier = cours[0];
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${fichier.nom_fichier}"`);
        
        // Vérifier si le fichier existe
        try {
            await fs.access(fichier.chemin_fichier);
            res.sendFile(path.resolve(fichier.chemin_fichier));
        } catch (error) {
            res.status(404).json({ success: false, message: 'Fichier non trouvé' });
        }
    } catch (error) {
        console.error('Erreur lors de la récupération du fichier:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// 8. Mettre à jour le statut d'un contact
app.put('/api/admin/contacts/:id/status', async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        
        if (!['nouveau', 'en_cours', 'repondu', 'ferme'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Statut invalide' });
        }

        const connection = await pool.getConnection();
        await connection.execute(
            'UPDATE contacts SET status = ? WHERE id = ?',
            [status, id]
        );
        connection.release();

        res.json({ success: true, message: 'Statut mis à jour' });
    } catch (error) {
        console.error('Erreur lors de la mise à jour du statut:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// 9. Statistiques (pour l'admin)
app.get('/api/admin/stats', async (req, res) => {
    try {
        const connection = await pool.getConnection();
        
        const [contactStats] = await connection.execute(`
            SELECT 
                COUNT(*) as total_contacts,
                SUM(CASE WHEN status = 'nouveau' THEN 1 ELSE 0 END) as nouveaux,
                SUM(CASE WHEN status = 'en_cours' THEN 1 ELSE 0 END) as en_cours,
                SUM(CASE WHEN status = 'repondu' THEN 1 ELSE 0 END) as repondus
            FROM contacts
        `);
        
        const [coursStats] = await connection.execute(`
            SELECT 
                COUNT(*) as total_cours,
                SUM(vues) as total_vues,
                AVG(taille_fichier) as taille_moyenne
            FROM cours WHERE actif = TRUE
        `);
        
        const [coursParCategorie] = await connection.execute(`
            SELECT cat.nom, COUNT(c.id) as nombre_cours
            FROM categories cat
            LEFT JOIN cours c ON cat.id = c.categorie_id AND c.actif = TRUE
            WHERE cat.actif = TRUE
            GROUP BY cat.id, cat.nom
        `);
        
        connection.release();

        res.json({ 
            success: true, 
            stats: {
                contacts: contactStats[0],
                cours: coursStats[0],
                categories: coursParCategorie
            }
        });
    } catch (error) {
        console.error('Erreur lors de la récupération des statistiques:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// Créer le dossier uploads s'il n'existe pas
async function createUploadsDir() {
    try {
        await fs.mkdir('uploads/courses', { recursive: true });
        console.log('📁 Dossier uploads créé');
    } catch (error) {
        console.error('Erreur lors de la création du dossier uploads:', error);
    }
}

// Démarrage du serveur
async function startServer() {
    await createUploadsDir();
    await initDatabase();
    
    app.listen(PORT, () => {
        console.log(`🚀 Serveur EduCode démarré sur le port ${PORT}`);
        console.log(`🌐 API disponible sur: http://localhost:${PORT}/api`);
        console.log(`📊 Panel admin: http://localhost:${PORT}/api/admin/stats`);
    });
}

// Gestion des erreurs
process.on('unhandledRejection', (err) => {
    console.error('Erreur non gérée:', err);
    process.exit(1);
});

// Démarrer le serveur
startServer().catch(console.error);

module.exports = app;