package dev.agenticsdlc.spike;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.time.Duration;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.oracle.OracleContainer;
import org.testcontainers.utility.DockerImageName;

@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Testcontainers
class OracleMigrationIT {

    @Container
    @ServiceConnection
    static OracleContainer oracle = new OracleContainer(
            // Tag 23-slim-faststart. Pinned by digest alone: Testcontainers rejects a name with both a tag and a digest.
            DockerImageName.parse("gvenzl/oracle-free@sha256:cebd977833411a42170777d8e9ccf616a028a2bb137ae96498354ab6c7510268")
                    .asCompatibleSubstituteFor("gvenzl/oracle-free"))
            // The default is one minute. On a PC with a slow disk the first start has taken almost six.
            .withStartupTimeout(Duration.ofMinutes(15));

    @Autowired
    DataSource dataSource;

    @Autowired
    Flyway flyway;

    @Autowired
    BookmarkRepository bookmarks;

    @Test
    void runsAgainstOracle() throws Exception {
        try (Connection connection = dataSource.getConnection()) {
            assertThat(connection.getMetaData().getDatabaseProductName()).isEqualTo("Oracle");
        }
    }

    @Test
    void flywayAppliedTheMigration() {
        assertThat(flyway.info().applied()).hasSize(1);
        assertThat(flyway.info().pending()).isEmpty();
    }

    @Test
    void jpaRoundTripsAgainstTheMigratedSchema() {
        Bookmark saved = bookmarks.saveAndFlush(new Bookmark("https://example.com"));
        assertThat(saved.getId()).isNotNull();
        assertThat(bookmarks.findById(saved.getId())).map(Bookmark::getUrl).contains("https://example.com");
    }
}
